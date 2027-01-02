use swc_atoms::Atom;
use swc_common::sync::Lrc;
use swc_common::{FileName, Globals, Mark, SourceMap, SyntaxContext, DUMMY_SP, GLOBALS};
use swc_ecma_ast::*;
use swc_ecma_codegen::{text_writer::JsWriter, Config as CodegenConfig, Emitter, Node};
use swc_ecma_parser::lexer::Lexer;
use swc_ecma_parser::{EsSyntax, Parser, StringInput, Syntax};
use swc_ecma_transforms_base::resolver;
use swc_ecma_compat_es2022::{private_in_object, static_blocks};
use swc_ecma_visit::{Visit, VisitMut, VisitMutWith, VisitWith};

fn count_capturing_groups(slice: &str) -> usize {
    let bytes = slice.as_bytes();
    let len = bytes.len();
    let mut count = 0;
    let mut in_class = false;
    let mut i = 0;
    while i < len {
        let b = bytes[i];
        if b == b'\\' {
            i += 2;
            continue;
        }
        if b == b'[' {
            in_class = true;
        } else if b == b']' && in_class {
            in_class = false;
        } else if !in_class && b == b'(' {
            if i + 1 >= len || bytes[i + 1] != b'?' {
                count += 1;
            } else if i + 3 < len
                && bytes[i + 2] == b'<'
                && bytes[i + 3] != b'='
                && bytes[i + 3] != b'!'
            {
                // Named capturing group `(?<name>...)`
                count += 1;
            }
        }
        i += 1;
    }
    count
}

fn is_alt_boundary_before(out: &str) -> bool {
    if out.is_empty() {
        return true;
    }
    out.ends_with('|') || out.ends_with('(') || out.ends_with("(?:")
}

fn is_alt_boundary_after(pattern: &[u8], pos: usize) -> bool {
    if pos >= pattern.len() {
        return true;
    }
    pattern[pos] == b'|' || pattern[pos] == b')'
}

fn has_inline_regex_modifier(pattern: &str) -> bool {
    let bytes = pattern.as_bytes();
    let mut i = 0;
    let mut in_class = false;
    while i < bytes.len() {
        if bytes[i] == b'\\' {
            i += 2;
            continue;
        }
        if bytes[i] == b'[' {
            in_class = true;
        } else if bytes[i] == b']' && in_class {
            in_class = false;
        } else if !in_class && i + 3 < bytes.len() && bytes[i] == b'(' && bytes[i + 1] == b'?' {
            let mut k = i + 2;
            while k < bytes.len() && matches!(bytes[k], b'i' | b'm' | b's' | b'-') {
                k += 1;
            }
            if k > i + 2 && k < bytes.len() && bytes[k] == b':' {
                return true;
            }
        }
        i += 1;
    }
    false
}

pub fn sanitize_safari15_regex_pattern(pattern: &str) -> (String, bool) {
    if !pattern.contains("(?<") && !has_inline_regex_modifier(pattern) {
        return (pattern.to_string(), false);
    }

    let bytes = pattern.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut in_class = false;
    let mut changed = false;
    let mut i = 0;

    while i < len {
        let b = bytes[i];
        if b == b'\\' {
            let end = (i + 2).min(len);
            out.push_str(&pattern[i..end]);
            i = end;
            continue;
        }
        if b == b'[' {
            in_class = true;
            out.push('[');
            i += 1;
            continue;
        }
        if b == b']' && in_class {
            in_class = false;
            out.push(']');
            i += 1;
            continue;
        }

        // ES2025 inline modifier group `(?i:...)` / `(?ims-i:...)` -> `(?:...)`
        if !in_class && i + 3 < len && b == b'(' && bytes[i + 1] == b'?' {
            let mut k = i + 2;
            while k < len && matches!(bytes[k], b'i' | b'm' | b's' | b'-') {
                k += 1;
            }
            if k > i + 2 && k < len && bytes[k] == b':' {
                out.push_str("(?:");
                changed = true;
                i = k + 1;
                continue;
            }
        }

        // ES2018 lookbehind `(?<=...)` / `(?<!...)` (unsupported before Safari 16.4)
        if !in_class
            && i + 4 <= len
            && b == b'('
            && bytes[i + 1] == b'?'
            && bytes[i + 2] == b'<'
            && (bytes[i + 3] == b'=' || bytes[i + 3] == b'!')
        {
            let mut depth = 1usize;
            let mut j = i + 4;
            let mut inner_class = false;
            while j < len && depth > 0 {
                let cj = bytes[j];
                if cj == b'\\' {
                    j = (j + 2).min(len);
                    continue;
                }
                if cj == b'[' {
                    inner_class = true;
                } else if cj == b']' && inner_class {
                    inner_class = false;
                } else if !inner_class {
                    if cj == b'(' {
                        depth += 1;
                    } else if cj == b')' {
                        depth -= 1;
                    }
                }
                j += 1;
            }
            let inner_end = j.saturating_sub(1).max(i + 4).min(len);
            let inner_slice = &pattern[i + 4..inner_end];
            let cap_count = count_capturing_groups(inner_slice);
            let caps = "()".repeat(cap_count);
            let standalone = is_alt_boundary_before(&out) && is_alt_boundary_after(bytes, j);
            if standalone {
                out.push_str("(?!x)x");
            }
            out.push_str(&caps);
            changed = true;
            i = j;
            continue;
        }

        let ch = pattern[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    if changed && out.is_empty() {
        out.push_str("(?!x)x");
    }

    (out, changed)
}

fn sanitize_regex_flags(flags: &str) -> (String, bool) {
    if !flags.contains('v') {
        return (flags.to_string(), false);
    }
    let mut out = String::with_capacity(flags.len());
    let mut has_u = flags.contains('u');
    for ch in flags.chars() {
        if ch == 'v' {
            if !has_u {
                out.push('u');
                has_u = true;
            }
        } else {
            out.push(ch);
        }
    }
    (out, true)
}

struct Safari16SyntaxDetector {
    found: bool,
}

impl Visit for Safari16SyntaxDetector {
    fn visit_class_member(&mut self, n: &ClassMember) {
        if matches!(n, ClassMember::StaticBlock(_)) {
            self.found = true;
            return;
        }
        n.visit_children_with(self);
    }

    fn visit_bin_expr(&mut self, n: &BinExpr) {
        if n.op == BinaryOp::In && matches!(&*n.left, Expr::PrivateName(_)) {
            self.found = true;
            return;
        }
        n.visit_children_with(self);
    }

    fn visit_regex(&mut self, n: &Regex) {
        if n.flags.contains('v')
            || n.exp.contains("(?<")
            || has_inline_regex_modifier(n.exp.as_str())
        {
            self.found = true;
        }
    }

    fn visit_new_expr(&mut self, n: &NewExpr) {
        if let Expr::Ident(id) = &*n.callee {
            if id.sym == *"RegExp" {
                if let Some(args) = &n.args {
                    if check_regexp_ctor_args(args) {
                        self.found = true;
                        return;
                    }
                }
            }
        }
        n.visit_children_with(self);
    }

    fn visit_call_expr(&mut self, n: &CallExpr) {
        if let Callee::Expr(callee) = &n.callee {
            if let Expr::Ident(id) = &**callee {
                if id.sym == *"RegExp" && check_regexp_ctor_args(&n.args) {
                    self.found = true;
                    return;
                }
            }
        }
        n.visit_children_with(self);
    }
}

fn check_regexp_ctor_args(args: &[ExprOrSpread]) -> bool {
    let pat_needs = args
        .first()
        .and_then(|a| match &*a.expr {
            Expr::Lit(Lit::Str(s)) => s.value.as_str(),
            _ => None,
        })
        .map(|s| s.contains("(?<") || has_inline_regex_modifier(s))
        .unwrap_or(false);
    let flag_needs = args
        .get(1)
        .and_then(|a| match &*a.expr {
            Expr::Lit(Lit::Str(s)) => s.value.as_str(),
            _ => None,
        })
        .map(|f| f.contains('v'))
        .unwrap_or(false);
    pat_needs || flag_needs
}

struct Safari15RegexAndEsmExprPass {
    is_module: bool,
    changed: bool,
}

impl Safari15RegexAndEsmExprPass {
    fn rewrite_regexp_args(&mut self, args: &mut [ExprOrSpread]) {
        if let Some(first) = args.first_mut() {
            if let Expr::Lit(Lit::Str(s)) = &mut *first.expr {
                if let Some(raw) = s.value.as_str() {
                    let (cleaned, ch) = sanitize_safari15_regex_pattern(raw);
                    if ch {
                        s.value = Atom::from(cleaned).into();
                        s.raw = None;
                        self.changed = true;
                    }
                }
            }
        }
        if let Some(second) = args.get_mut(1) {
            if let Expr::Lit(Lit::Str(f)) = &mut *second.expr {
                if let Some(raw_f) = f.value.as_str() {
                    let (cleaned_f, ch) = sanitize_regex_flags(raw_f);
                    if ch {
                        f.value = Atom::from(cleaned_f).into();
                        f.raw = None;
                        self.changed = true;
                    }
                }
            }
        }
    }
}

impl VisitMut for Safari15RegexAndEsmExprPass {
    fn visit_mut_regex(&mut self, n: &mut Regex) {
        let (next_exp, exp_ch) = sanitize_safari15_regex_pattern(n.exp.as_str());
        if exp_ch {
            n.exp = Atom::from(next_exp);
            self.changed = true;
        }
        let (next_flags, flag_ch) = sanitize_regex_flags(n.flags.as_str());
        if flag_ch {
            n.flags = Atom::from(next_flags);
            self.changed = true;
        }
    }

    fn visit_mut_new_expr(&mut self, n: &mut NewExpr) {
        n.visit_mut_children_with(self);
        if let Expr::Ident(id) = &*n.callee {
            if id.sym == *"RegExp" {
                if let Some(args) = &mut n.args {
                    self.rewrite_regexp_args(args);
                }
            }
        }
    }

    fn visit_mut_call_expr(&mut self, n: &mut CallExpr) {
        n.visit_mut_children_with(self);
        if self.is_module && matches!(n.callee, Callee::Import(_)) {
            n.callee = Callee::Expr(Box::new(Expr::Ident(Ident::new_no_ctxt(
                Atom::from("__slf_import"),
                DUMMY_SP,
            ))));
            if n.args.len() > 1 {
                n.args.truncate(1);
            }
            self.changed = true;
            return;
        }
        if let Callee::Expr(callee) = &n.callee {
            if let Expr::Ident(id) = &**callee {
                if id.sym == *"RegExp" {
                    self.rewrite_regexp_args(&mut n.args);
                }
            }
        }
    }

    fn visit_mut_expr(&mut self, n: &mut Expr) {
        n.visit_mut_children_with(self);
        if self.is_module {
            if let Expr::MetaProp(mp) = n {
                if mp.kind == MetaPropKind::ImportMeta {
                    *n = Expr::Ident(Ident::new_no_ctxt(Atom::from("__slf_meta"), DUMMY_SP));
                    self.changed = true;
                }
            }
        }
    }
}

fn make_ident(name: &str) -> Ident {
    Ident::new(Atom::from(name), DUMMY_SP, SyntaxContext::empty())
}

fn module_export_name_str(n: &ModuleExportName) -> String {
    match n {
        ModuleExportName::Ident(id) => id.sym.to_string(),
        ModuleExportName::Str(s) => s.value.to_string_lossy().into_owned(),
    }
}

fn collect_pat_idents(pat: &Pat, out: &mut Vec<String>) {
    match pat {
        Pat::Ident(bi) => out.push(bi.id.sym.to_string()),
        Pat::Array(arr) => {
            for elem in arr.elems.iter().flatten() {
                collect_pat_idents(elem, out);
            }
        }
        Pat::Rest(rest) => collect_pat_idents(&rest.arg, out),
        Pat::Object(obj) => {
            for prop in &obj.props {
                match prop {
                    ObjectPatProp::KeyValue(kv) => collect_pat_idents(&kv.value, out),
                    ObjectPatProp::Assign(assign) => out.push(assign.key.sym.to_string()),
                    ObjectPatProp::Rest(rest) => collect_pat_idents(&rest.arg, out),
                }
            }
        }
        Pat::Assign(assign) => collect_pat_idents(&assign.left, out),
        Pat::Invalid(_) | Pat::Expr(_) => {}
    }
}

fn await_import_expr(spec_str: &Str) -> Expr {
    Expr::Await(AwaitExpr {
        span: DUMMY_SP,
        arg: Box::new(Expr::Call(CallExpr {
            span: DUMMY_SP,
            ctxt: SyntaxContext::empty(),
            callee: Callee::Expr(Box::new(Expr::Ident(make_ident("__slf_import")))),
            args: vec![ExprOrSpread {
                spread: None,
                expr: Box::new(Expr::Lit(Lit::Str(Str {
                    span: DUMMY_SP,
                    value: spec_str.value.clone(),
                    raw: None,
                }))),
            }],
            type_args: None,
        })),
    })
}

fn member_prop_expr(obj_ident: &str, key: &str) -> Expr {
    Expr::Member(MemberExpr {
        span: DUMMY_SP,
        obj: Box::new(Expr::Ident(make_ident(obj_ident))),
        prop: MemberProp::Computed(ComputedPropName {
            span: DUMMY_SP,
            expr: Box::new(Expr::Lit(Lit::Str(Str {
                span: DUMMY_SP,
                value: Atom::from(key).into(),
                raw: None,
            }))),
        }),
    })
}

fn var_decl_stmt(kind: VarDeclKind, decls: Vec<VarDeclarator>) -> Stmt {
    Stmt::Decl(Decl::Var(Box::new(VarDecl {
        span: DUMMY_SP,
        ctxt: SyntaxContext::empty(),
        kind,
        declare: false,
        decls,
    })))
}

fn single_var_stmt(kind: VarDeclKind, name: &str, init: Expr) -> Stmt {
    var_decl_stmt(
        kind,
        vec![VarDeclarator {
            span: DUMMY_SP,
            name: Pat::Ident(BindingIdent {
                id: make_ident(name),
                type_ann: None,
            }),
            init: Some(Box::new(init)),
            definite: false,
        }],
    )
}

fn build_live_exports_define_stmt(getters: &[(String, Expr)]) -> Stmt {
    let mut seen = std::collections::HashSet::new();
    let mut props = Vec::with_capacity(getters.len());

    for (exported_name, getter_ret_expr) in getters {
        if !seen.insert(exported_name.clone()) {
            continue;
        }
        // `{ enumerable: true, configurable: true, get: () => { try { return <expr>; } catch (_) { return undefined; } } }`
        let try_body = FunctionBody {
            span: DUMMY_SP,
            stmts: vec![Stmt::Try(Box::new(TryStmt {
                span: DUMMY_SP,
                block: BlockStmt {
                    span: DUMMY_SP,
                    ctxt: SyntaxContext::empty(),
                    stmts: vec![Stmt::Return(ReturnStmt {
                        span: DUMMY_SP,
                        arg: Some(Box::new(getter_ret_expr.clone())),
                    })],
                },
                handler: Some(CatchClause {
                    span: DUMMY_SP,
                    param: None,
                    body: BlockStmt {
                        span: DUMMY_SP,
                        ctxt: SyntaxContext::empty(),
                        stmts: vec![Stmt::Return(ReturnStmt {
                            span: DUMMY_SP,
                            arg: Some(Box::new(Expr::Ident(make_ident("undefined")))),
                        })],
                    },
                }),
                finalizer: None,
            }))],
        };

        let descriptor = Expr::Object(ObjectLit {
            span: DUMMY_SP,
            props: vec![
                PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
                    key: PropName::Ident(IdentName::new(Atom::from("enumerable"), DUMMY_SP)),
                    value: Box::new(Expr::Lit(Lit::Bool(Bool {
                        span: DUMMY_SP,
                        value: true,
                    }))),
                }))),
                PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
                    key: PropName::Ident(IdentName::new(Atom::from("configurable"), DUMMY_SP)),
                    value: Box::new(Expr::Lit(Lit::Bool(Bool {
                        span: DUMMY_SP,
                        value: true,
                    }))),
                }))),
                PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
                    key: PropName::Ident(IdentName::new(Atom::from("get"), DUMMY_SP)),
                    value: Box::new(Expr::Arrow(ArrowExpr {
                        span: DUMMY_SP,
                        ctxt: SyntaxContext::empty(),
                        params: vec![],
                        body: Box::new(ArrowFunctionBody::FunctionBody(try_body)),
                        is_async: false,
                        is_generator: false,
                        type_params: None,
                        return_type: None,
                    })),
                }))),
            ],
        });

        props.push(PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
            key: PropName::Str(Str {
                span: DUMMY_SP,
                value: Atom::from(exported_name.as_str()).into(),
                raw: None,
            }),
            value: Box::new(descriptor),
        }))));
    }

    // `Object.defineProperties(__slf_exports, { ... });`
    Stmt::Expr(ExprStmt {
        span: DUMMY_SP,
        expr: Box::new(Expr::Call(CallExpr {
            span: DUMMY_SP,
            ctxt: SyntaxContext::empty(),
            callee: Callee::Expr(Box::new(Expr::Member(MemberExpr {
                span: DUMMY_SP,
                obj: Box::new(Expr::Ident(make_ident("Object"))),
                prop: MemberProp::Ident(IdentName::new(Atom::from("defineProperties"), DUMMY_SP)),
            }))),
            args: vec![
                ExprOrSpread {
                    spread: None,
                    expr: Box::new(Expr::Ident(make_ident("__slf_exports"))),
                },
                ExprOrSpread {
                    spread: None,
                    expr: Box::new(Expr::Object(ObjectLit {
                        span: DUMMY_SP,
                        props,
                    })),
                },
            ],
            type_args: None,
        })),
    })
}

fn build_export_all_forward_stmt(ns_var: &str) -> Stmt {
    // Forward all non-"default" enumerable properties from `ns_var` onto `__slf_exports` with live getters
    // `for (var __slf_k of Object.keys(<ns_var>)) if (__slf_k !== "default" && !(__slf_k in __slf_exports)) ((k) => Object.defineProperty(__slf_exports, k, { enumerable: true, configurable: true, get: () => <ns_var>[k] }))(__slf_k);`
    let k_param = make_ident("__k");
    let define_call = Expr::Call(CallExpr {
        span: DUMMY_SP,
        ctxt: SyntaxContext::empty(),
        callee: Callee::Expr(Box::new(Expr::Member(MemberExpr {
            span: DUMMY_SP,
            obj: Box::new(Expr::Ident(make_ident("Object"))),
            prop: MemberProp::Ident(IdentName::new(Atom::from("defineProperty"), DUMMY_SP)),
        }))),
        args: vec![
            ExprOrSpread {
                spread: None,
                expr: Box::new(Expr::Ident(make_ident("__slf_exports"))),
            },
            ExprOrSpread {
                spread: None,
                expr: Box::new(Expr::Ident(k_param.clone())),
            },
            ExprOrSpread {
                spread: None,
                expr: Box::new(Expr::Object(ObjectLit {
                    span: DUMMY_SP,
                    props: vec![
                        PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
                            key: PropName::Ident(IdentName::new(
                                Atom::from("enumerable"),
                                DUMMY_SP,
                            )),
                            value: Box::new(Expr::Lit(Lit::Bool(Bool {
                                span: DUMMY_SP,
                                value: true,
                            }))),
                        }))),
                        PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
                            key: PropName::Ident(IdentName::new(
                                Atom::from("configurable"),
                                DUMMY_SP,
                            )),
                            value: Box::new(Expr::Lit(Lit::Bool(Bool {
                                span: DUMMY_SP,
                                value: true,
                            }))),
                        }))),
                        PropOrSpread::Prop(Box::new(Prop::KeyValue(KeyValueProp {
                            key: PropName::Ident(IdentName::new(Atom::from("get"), DUMMY_SP)),
                            value: Box::new(Expr::Arrow(ArrowExpr {
                                span: DUMMY_SP,
                                ctxt: SyntaxContext::empty(),
                                params: vec![],
                                body: Box::new(ArrowFunctionBody::Expr(Box::new(Expr::Member(
                                    MemberExpr {
                                        span: DUMMY_SP,
                                        obj: Box::new(Expr::Ident(make_ident(ns_var))),
                                        prop: MemberProp::Computed(ComputedPropName {
                                            span: DUMMY_SP,
                                            expr: Box::new(Expr::Ident(k_param.clone())),
                                        }),
                                    },
                                )))),
                                is_async: false,
                                is_generator: false,
                                type_params: None,
                                return_type: None,
                            })),
                        }))),
                    ],
                })),
            },
        ],
        type_args: None,
    });

    let arrow_iife = Expr::Call(CallExpr {
        span: DUMMY_SP,
        ctxt: SyntaxContext::empty(),
        callee: Callee::Expr(Box::new(Expr::Paren(ParenExpr {
            span: DUMMY_SP,
            expr: Box::new(Expr::Arrow(ArrowExpr {
                span: DUMMY_SP,
                ctxt: SyntaxContext::empty(),
                params: vec![Pat::Ident(BindingIdent {
                    id: k_param,
                    type_ann: None,
                })],
                body: Box::new(ArrowFunctionBody::Expr(Box::new(define_call))),
                is_async: false,
                is_generator: false,
                type_params: None,
                return_type: None,
            })),
        }))),
        args: vec![ExprOrSpread {
            spread: None,
            expr: Box::new(Expr::Ident(make_ident("__slf_ek"))),
        }],
        type_args: None,
    });

    let cond = Expr::Bin(BinExpr {
        span: DUMMY_SP,
        op: BinaryOp::LogicalAnd,
        left: Box::new(Expr::Bin(BinExpr {
            span: DUMMY_SP,
            op: BinaryOp::NotEqEq,
            left: Box::new(Expr::Ident(make_ident("__slf_ek"))),
            right: Box::new(Expr::Lit(Lit::Str(Str {
                span: DUMMY_SP,
                value: Atom::from("default").into(),
                raw: None,
            }))),
        })),
        right: Box::new(Expr::Unary(UnaryExpr {
            span: DUMMY_SP,
            op: UnaryOp::Bang,
            arg: Box::new(Expr::Paren(ParenExpr {
                span: DUMMY_SP,
                expr: Box::new(Expr::Bin(BinExpr {
                    span: DUMMY_SP,
                    op: BinaryOp::In,
                    left: Box::new(Expr::Ident(make_ident("__slf_ek"))),
                    right: Box::new(Expr::Ident(make_ident("__slf_exports"))),
                })),
            })),
        })),
    });

    Stmt::ForOf(ForOfStmt {
        span: DUMMY_SP,
        is_await: false,
        left: ForHead::VarDecl(Box::new(VarDecl {
            span: DUMMY_SP,
            ctxt: SyntaxContext::empty(),
            kind: VarDeclKind::Var,
            declare: false,
            decls: vec![VarDeclarator {
                span: DUMMY_SP,
                name: Pat::Ident(BindingIdent {
                    id: make_ident("__slf_ek"),
                    type_ann: None,
                }),
                init: None,
                definite: false,
            }],
        })),
        right: Box::new(Expr::Call(CallExpr {
            span: DUMMY_SP,
            ctxt: SyntaxContext::empty(),
            callee: Callee::Expr(Box::new(Expr::Member(MemberExpr {
                span: DUMMY_SP,
                obj: Box::new(Expr::Ident(make_ident("Object"))),
                prop: MemberProp::Ident(IdentName::new(Atom::from("keys"), DUMMY_SP)),
            }))),
            args: vec![ExprOrSpread {
                spread: None,
                expr: Box::new(Expr::Ident(make_ident(ns_var))),
            }],
            type_args: None,
        })),
        body: Box::new(Stmt::If(IfStmt {
            span: DUMMY_SP,
            test: Box::new(cond),
            cons: Box::new(Stmt::Expr(ExprStmt {
                span: DUMMY_SP,
                expr: Box::new(arrow_iife),
            })),
            alt: None,
        })),
    })
}

fn lower_esm_module_items(module: &mut Module) {
    let old_items = std::mem::take(&mut module.body);
    let mut new_stmts: Vec<Stmt> = Vec::with_capacity(old_items.len() + 4);
    let mut live_getters: Vec<(String, Expr)> = Vec::new();
    let mut seq: usize = 0;

    for item in old_items {
        match item {
            ModuleItem::Stmt(stmt) => new_stmts.push(stmt),
            ModuleItem::ModuleDecl(decl) => match decl {
                ModuleDecl::Import(imp) => {
                    if imp.type_only {
                        continue;
                    }
                    let import_call = await_import_expr(&imp.src);
                    if imp.specifiers.is_empty() {
                        new_stmts.push(Stmt::Expr(ExprStmt {
                            span: DUMMY_SP,
                            expr: Box::new(import_call),
                        }));
                    } else {
                        seq += 1;
                        let mod_tmp = format!("__slf_m{seq}");
                        new_stmts.push(single_var_stmt(VarDeclKind::Var, &mod_tmp, import_call));
                        let mut bind_decls = Vec::with_capacity(imp.specifiers.len());
                        for spec in imp.specifiers {
                            match spec {
                                ImportSpecifier::Default(d) => {
                                    bind_decls.push(VarDeclarator {
                                        span: DUMMY_SP,
                                        name: Pat::Ident(BindingIdent {
                                            id: d.local,
                                            type_ann: None,
                                        }),
                                        init: Some(Box::new(member_prop_expr(&mod_tmp, "default"))),
                                        definite: false,
                                    });
                                }
                                ImportSpecifier::Namespace(ns) => {
                                    bind_decls.push(VarDeclarator {
                                        span: DUMMY_SP,
                                        name: Pat::Ident(BindingIdent {
                                            id: ns.local,
                                            type_ann: None,
                                        }),
                                        init: Some(Box::new(Expr::Ident(make_ident(&mod_tmp)))),
                                        definite: false,
                                    });
                                }
                                ImportSpecifier::Named(n) => {
                                    if n.is_type_only {
                                        continue;
                                    }
                                    let imported_key = n
                                        .imported
                                        .as_ref()
                                        .map(module_export_name_str)
                                        .unwrap_or_else(|| n.local.sym.to_string());
                                    bind_decls.push(VarDeclarator {
                                        span: DUMMY_SP,
                                        name: Pat::Ident(BindingIdent {
                                            id: n.local,
                                            type_ann: None,
                                        }),
                                        init: Some(Box::new(member_prop_expr(
                                            &mod_tmp,
                                            &imported_key,
                                        ))),
                                        definite: false,
                                    });
                                }
                            }
                        }
                        if !bind_decls.is_empty() {
                            new_stmts.push(var_decl_stmt(VarDeclKind::Var, bind_decls));
                        }
                    }
                }
                ModuleDecl::ExportDecl(exp_decl) => match exp_decl.decl {
                    Decl::Fn(fn_decl) => {
                        let name = fn_decl.ident.sym.to_string();
                        live_getters.push((name.clone(), Expr::Ident(fn_decl.ident.clone())));
                        new_stmts.push(Stmt::Decl(Decl::Fn(fn_decl)));
                    }
                    Decl::Class(cls_decl) => {
                        let name = cls_decl.ident.sym.to_string();
                        live_getters.push((name.clone(), Expr::Ident(cls_decl.ident.clone())));
                        new_stmts.push(Stmt::Decl(Decl::Class(cls_decl)));
                    }
                    Decl::Var(var_decl) => {
                        let mut bound = Vec::new();
                        for d in &var_decl.decls {
                            collect_pat_idents(&d.name, &mut bound);
                        }
                        for b in bound {
                            live_getters.push((b.clone(), Expr::Ident(make_ident(&b))));
                        }
                        new_stmts.push(Stmt::Decl(Decl::Var(var_decl)));
                    }
                    other => new_stmts.push(Stmt::Decl(other)),
                },
                ModuleDecl::ExportNamed(named) => {
                    if named.type_only {
                        continue;
                    }
                    if let Some(src) = named.src {
                        seq += 1;
                        let re_tmp = format!("__slf_re{seq}");
                        new_stmts.push(single_var_stmt(
                            VarDeclKind::Var,
                            &re_tmp,
                            await_import_expr(&src),
                        ));
                        for spec in named.specifiers {
                            match spec {
                                ExportSpecifier::Namespace(ns) => {
                                    let exp = module_export_name_str(&ns.name);
                                    live_getters.push((exp, Expr::Ident(make_ident(&re_tmp))));
                                }
                                ExportSpecifier::Default(d) => {
                                    live_getters.push((
                                        d.exported.sym.to_string(),
                                        member_prop_expr(&re_tmp, "default"),
                                    ));
                                }
                                ExportSpecifier::Named(n) => {
                                    if n.is_type_only {
                                        continue;
                                    }
                                    let orig = module_export_name_str(&n.orig);
                                    let exp = n
                                        .exported
                                        .as_ref()
                                        .map(module_export_name_str)
                                        .unwrap_or_else(|| orig.clone());
                                    live_getters.push((exp, member_prop_expr(&re_tmp, &orig)));
                                }
                            }
                        }
                    } else {
                        for spec in named.specifiers {
                            if let ExportSpecifier::Named(n) = spec {
                                if n.is_type_only {
                                    continue;
                                }
                                match &n.orig {
                                    ModuleExportName::Ident(orig_id) => {
                                        let exp = n
                                            .exported
                                            .as_ref()
                                            .map(module_export_name_str)
                                            .unwrap_or_else(|| orig_id.sym.to_string());
                                        live_getters.push((exp, Expr::Ident(orig_id.clone())));
                                    }
                                    ModuleExportName::Str(s) => {
                                        let orig_s = s.value.to_string_lossy().into_owned();
                                        let exp = n
                                            .exported
                                            .as_ref()
                                            .map(module_export_name_str)
                                            .unwrap_or_else(|| orig_s.clone());
                                        live_getters
                                            .push((exp, Expr::Ident(make_ident(&orig_s))));
                                    }
                                }
                            }
                        }
                    }
                }
                ModuleDecl::ExportDefaultDecl(def_decl) => match def_decl.decl {
                    DefaultDecl::Fn(fn_expr) => {
                        if let Some(id) = fn_expr.ident {
                            live_getters.push(("default".to_string(), Expr::Ident(id.clone())));
                            new_stmts.push(Stmt::Decl(Decl::Fn(FnDecl {
                                ident: id,
                                declare: false,
                                function: fn_expr.function,
                            })));
                        } else {
                            seq += 1;
                            let def_tmp = format!("__slf_def{seq}");
                            live_getters.push((
                                "default".to_string(),
                                Expr::Ident(make_ident(&def_tmp)),
                            ));
                            new_stmts.push(single_var_stmt(
                                VarDeclKind::Var,
                                &def_tmp,
                                Expr::Fn(fn_expr),
                            ));
                        }
                    }
                    DefaultDecl::Class(cls_expr) => {
                        if let Some(id) = cls_expr.ident {
                            live_getters.push(("default".to_string(), Expr::Ident(id.clone())));
                            new_stmts.push(Stmt::Decl(Decl::Class(ClassDecl {
                                ident: id,
                                declare: false,
                                class: cls_expr.class,
                            })));
                        } else {
                            seq += 1;
                            let def_tmp = format!("__slf_def{seq}");
                            live_getters.push((
                                "default".to_string(),
                                Expr::Ident(make_ident(&def_tmp)),
                            ));
                            new_stmts.push(single_var_stmt(
                                VarDeclKind::Var,
                                &def_tmp,
                                Expr::Class(cls_expr),
                            ));
                        }
                    }
                    DefaultDecl::TsInterfaceDecl(_) => {}
                },
                ModuleDecl::ExportDefaultExpr(def_expr) => {
                    seq += 1;
                    let def_tmp = format!("__slf_def{seq}");
                    live_getters.push((
                        "default".to_string(),
                        Expr::Ident(make_ident(&def_tmp)),
                    ));
                    new_stmts.push(single_var_stmt(
                        VarDeclKind::Var,
                        &def_tmp,
                        *def_expr.expr,
                    ));
                }
                ModuleDecl::ExportAll(exp_all) => {
                    if exp_all.type_only {
                        continue;
                    }
                    seq += 1;
                    let all_tmp = format!("__slf_all{seq}");
                    new_stmts.push(single_var_stmt(
                        VarDeclKind::Var,
                        &all_tmp,
                        await_import_expr(&exp_all.src),
                    ));
                    new_stmts.push(build_export_all_forward_stmt(&all_tmp));
                }
                _ => {}
            },
        }
    }

    let mut final_body = Vec::with_capacity(new_stmts.len() + 1);
    if !live_getters.is_empty() {
        final_body.push(ModuleItem::Stmt(build_live_exports_define_stmt(
            &live_getters,
        )));
    }
    for s in new_stmts {
        final_body.push(ModuleItem::Stmt(s));
    }
    module.body = final_body;
}

fn might_contain_safari16_classic_syntax(src: &str) -> bool {
    src.contains("static")
        || src.contains('#')
        || src.contains("(?<")
        || src.contains("(?")
        || src.contains('/')
}

pub fn compile_js_for_safari15(
    src: &str,
    url: &str,
    is_module: bool,
) -> Result<(String, bool), String> {
    if src.is_empty() {
        return Ok((String::new(), false));
    }
    if !is_module && !might_contain_safari16_classic_syntax(src) {
        return Ok((src.to_string(), false));
    }

    let cm: Lrc<SourceMap> = Default::default();
    let fm = cm.new_source_file(
        FileName::Custom(if url.is_empty() {
            "script.js".to_string()
        } else {
            url.to_string()
        })
        .into(),
        src.to_string(),
    );

    let es_syntax = Syntax::Es(EsSyntax {
        jsx: false,
        fn_bind: false,
        decorators: false,
        decorators_before_export: false,
        export_default_from: true,
        import_attributes: true,
        allow_super_outside_method: true,
        allow_return_outside_function: !is_module,
        auto_accessors: true,
        explicit_resource_management: true,
    });

    let program = if is_module {
        let lexer = Lexer::new(es_syntax, EsVersion::EsNext, StringInput::from(&*fm), None);
        let mut parser = Parser::new_from(lexer);
        let module = parser
            .parse_module()
            .map_err(|e| format!("SWC module parse error: {:?}", e.into_kind()))?;
        Program::Module(module)
    } else {
        let lexer = Lexer::new(es_syntax, EsVersion::EsNext, StringInput::from(&*fm), None);
        let mut parser = Parser::new_from(lexer);
        match parser.parse_script() {
            Ok(script) => Program::Script(script),
            Err(script_err) => {
                let lexer2 =
                    Lexer::new(es_syntax, EsVersion::EsNext, StringInput::from(&*fm), None);
                let mut parser2 = Parser::new_from(lexer2);
                match parser2.parse_module() {
                    // A module-only parse must not send static imports/exports to
                    // the classic evaluator. The ESM loader owns this source.
                    Ok(_) => return Ok((src.to_string(), false)),
                    Err(_) => {
                        return Err(format!(
                            "SWC classic script parse error: {:?}",
                            script_err.into_kind()
                        ));
                    }
                }
            }
        }
    };

    // Exact AST bailout for classic scripts that already contain zero Safari 16+ syntax
    if !is_module {
        let mut detector = Safari16SyntaxDetector { found: false };
        program.visit_with(&mut detector);
        if !detector.found {
            return Ok((src.to_string(), false));
        }
    }

    let globals = Globals::default();
    let (mut program, changed) = GLOBALS.set(&globals, || {
        let mut prog = program;
        let mut ch = is_module;
        let unresolved_mark = Mark::new();
        let top_level_mark = Mark::new();

        // 1. Official SWC scope resolver + ES2022 `class { static {} }` & `#priv in obj` lowering
        if src.contains("static") || src.contains('#') {
            prog = prog.apply(resolver(unresolved_mark, top_level_mark, false));
            prog = prog.apply(static_blocks());
            prog = prog.apply(private_in_object());
            ch = true;
        }

        // 2. AST-only RegExp lookbehind / `/v` flag / inline modifier pass + dynamic `import()` & `import.meta`
        let mut expr_pass = Safari15RegexAndEsmExprPass {
            is_module,
            changed: false,
        };
        prog.visit_mut_with(&mut expr_pass);
        if expr_pass.changed {
            ch = true;
        }

        // 3. AST-only ESM top-level `import` / `export` lowering to `__slf_import` / `__slf_exports`
        if is_module {
            if let Program::Module(ref mut module) = prog {
                lower_esm_module_items(module);
            }
        }

        (prog, ch)
    });

    if !is_module && !changed {
        return Ok((src.to_string(), false));
    }

    // Strip leading `"use strict"` directive on classic global scripts so global `var` binds onto `window`
    if !is_module {
        if let Program::Script(ref mut script) = program {
            if let Some(Stmt::Expr(ExprStmt { expr, .. })) = script.body.first() {
                if let Expr::Lit(Lit::Str(s)) = &**expr {
                    if s.value == *"use strict" {
                        script.body.remove(0);
                    }
                }
            }
        }
    }

    let mut buf = Vec::with_capacity(src.len());
    {
        let mut emitter = Emitter {
            cfg: CodegenConfig::default().with_minify(true),
            cm: cm.clone(),
            comments: None,
            wr: JsWriter::new(cm, "\n", &mut buf, None),
        };
        program
            .emit_with(&mut emitter)
            .map_err(|e| format!("SWC codegen error: {e}"))?;
    }
    let emitted = String::from_utf8(buf).map_err(|e| format!("SWC UTF-8 emit error: {e}"))?;
    Ok((emitted, true))
}
