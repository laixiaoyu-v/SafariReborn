pub mod css_compiler;
pub mod js_compiler;

use std::ffi::CString;
use std::os::raw::c_char;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::ptr;
use std::slice;

#[repr(C)]
pub struct SLFCompileResult {
    pub data: *mut c_char,
    pub len: usize,
    pub error: *mut c_char,
    pub ok: bool,
    pub changed: bool,
}

impl SLFCompileResult {
    fn success(output: String, changed: bool) -> Self {
        let len = output.len();
        // Sanitize interior NUL bytes if any existed in source comments/strings so CString never fails
        let safe_bytes = if output.as_bytes().contains(&0) {
            output
                .into_bytes()
                .into_iter()
                .map(|b| if b == 0 { b' ' } else { b })
                .collect::<Vec<u8>>()
        } else {
            output.into_bytes()
        };
        match CString::new(safe_bytes) {
            Ok(cstr) => Self {
                data: cstr.into_raw(),
                len,
                error: ptr::null_mut(),
                ok: true,
                changed,
            },
            Err(e) => Self::failure(format!("CString NUL error: {e}")),
        }
    }

    fn failure(msg: String) -> Self {
        let clean = msg.replace('\0', " ");
        let err_ptr = CString::new(clean)
            .map(CString::into_raw)
            .unwrap_or(ptr::null_mut());
        Self {
            data: ptr::null_mut(),
            len: 0,
            error: err_ptr,
            ok: false,
            changed: false,
        }
    }
}

unsafe fn slice_to_str<'a>(ptr: *const c_char, len: usize) -> Result<&'a str, String> {
    if ptr.is_null() {
        if len == 0 {
            return Ok("");
        }
        return Err("Null input pointer with non-zero length".to_string());
    }
    let bytes = unsafe { slice::from_raw_parts(ptr as *const u8, len) };
    std::str::from_utf8(bytes).map_err(|e| format!("Invalid UTF-8 input: {e}"))
}

#[no_mangle]
pub unsafe extern "C" fn slf_compile_js(
    src_utf8: *const c_char,
    src_len: usize,
    url_utf8: *const c_char,
    url_len: usize,
    is_module: bool,
) -> SLFCompileResult {
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        let src = unsafe { slice_to_str(src_utf8, src_len)? };
        let url = unsafe { slice_to_str(url_utf8, url_len)? };
        js_compiler::compile_js_for_safari15(src, url, is_module)
    }));

    match outcome {
        Ok(Ok((code, changed))) => SLFCompileResult::success(code, changed),
        Ok(Err(err)) => SLFCompileResult::failure(err),
        Err(_) => SLFCompileResult::failure("Rust SWC compiler caught panic".to_string()),
    }
}

#[no_mangle]
pub unsafe extern "C" fn slf_compile_css(
    css_utf8: *const c_char,
    css_len: usize,
    base_url_utf8: *const c_char,
    base_url_len: usize,
) -> SLFCompileResult {
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        let css = unsafe { slice_to_str(css_utf8, css_len)? };
        let base_url = unsafe { slice_to_str(base_url_utf8, base_url_len)? };
        css_compiler::compile_css_for_safari15(css, base_url)
    }));

    match outcome {
        Ok(Ok((css_out, changed))) => SLFCompileResult::success(css_out, changed),
        Ok(Err(err)) => SLFCompileResult::failure(err),
        Err(_) => SLFCompileResult::failure("Rust LightningCSS compiler caught panic".to_string()),
    }
}

#[no_mangle]
pub unsafe extern "C" fn slf_free_result(res: SLFCompileResult) {
    if !res.data.is_null() {
        unsafe {
            let _ = CString::from_raw(res.data);
        }
    }
    if !res.error.is_null() {
        unsafe {
            let _ = CString::from_raw(res.error);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::CStr;

    #[test]
    fn swc_lowers_nested_static_blocks_and_preserves_strings_with_fake_imports() {
        let input = r#"
            import defVal, { alpha as a, beta } from "./dep.js";
            import * as ns from "./ns-dep.js";
            import cfg from "./config.json" with { type: "json" };
            const codeTemplate = `
              import fake from "should-not-touch";
              export default class Fake { static { broken(); } }
            `;
            class Outer {
              static count = 10;
              static {
                this.count += 5;
                this.Inner = class Inner {
                  static {
                    this.tag = "nested-ok";
                  }
                };
              }
            }
            export default function hoistedHelper() {
              return Outer.count;
            }
            export const computed = hoistedHelper() + a + beta, { x, y: renamedY } = cfg;
            export async function lazyLoad(p) {
              return import("./chunk-" + p + ".js");
            }
            export const metaUrl = import.meta.url;
            export { codeTemplate, ns };
        "#;

        let (compiled, changed) =
            js_compiler::compile_js_for_safari15(input, "https://api.hoody.com/app.js", true)
                .expect("SWC module compile should succeed");
        assert!(changed);
        // Must lower real `static {` blocks
        assert!(!compiled.contains("this.Inner = class Inner {\n                  static {"));
        // Must NOT corrupt fake `import` / `export` inside template string!
        assert!(compiled.contains("import fake from \"should-not-touch\""));
        // Must use `__slf_import`, `__slf_exports`, and `__slf_meta`
        assert!(compiled.contains("__slf_import"));
        assert!(compiled.contains("__slf_exports"));
        assert!(compiled.contains("__slf_meta"));
        // Must keep local binding `hoistedHelper` callable inside module!
        assert!(compiled.contains("function hoistedHelper"));
        // Must strip `with { type: "json" }`
        assert!(!compiled.contains("with {"));
    }

    #[test]
    fn swc_lowers_regex_lookbehinds_v_flag_and_inline_modifiers_only_on_ast_regexes() {
        let input = r#"
            const notARegex = "/(?<=keep_in_string)/v";
            const domainRe = /^(?!-)[a-z0-9-]+(?<!-)$/;
            const setRe = /[a-z]/v;
            const modRe = /(?i:hello)/;
            const capRe = /(?<=(secret_))\[hidden\]/;
            const pureLb = /(?<=foo)/g;
            const dynRe = new RegExp("(?<!bad)good", "gv");
            export { notARegex, domainRe, setRe, modRe, capRe, pureLb, dynRe };
        "#;

        let (compiled, changed) =
            js_compiler::compile_js_for_safari15(input, "https://api.hoody.com/re.js", true)
                .expect("SWC regex compile should succeed");
        assert!(changed);
        // String literal MUST stay untouched!
        assert!(compiled.contains("\"/(?<=keep_in_string)/v\""));
        // Real regex AST nodes MUST have lookbehinds, `/v`, and `(?i:` lowered!
        assert!(!compiled.contains("(?<!-)$/"));
        assert!(!compiled.contains("/[a-z]/v"));
        assert!(!compiled.contains("(?i:hello)"));
        assert!(compiled.contains("(?!x)x"));
    }

    #[test]
    fn classic_recovery_never_emits_static_imports_for_script_evaluation() {
        let src = r#"import { render } from "./view.js"; render(/(?<!-)$/);"#;
        let url = "https://example.com/app.js";
        let (_, changed) = js_compiler::compile_js_for_safari15(src, url, false)
            .expect("module should be skipped by classic recovery");
        assert!(!changed, "classic evaluator must not receive a module");
        let (out, changed) = js_compiler::compile_js_for_safari15(src, url, true).unwrap();
        assert!(changed && out.contains("__slf_import("));
        let (out, changed) = js_compiler::compile_js_for_safari15(
            "window.legacy = /(?<!-)$/;", url, false,
        ).unwrap();
        assert!(changed && !out.contains("(?<!"));
    }

    #[test]
    fn classic_script_fast_bailout_when_already_safari15_compatible() {
        let plain = "function add(a, b) { return a?.x ?? b; }";
        let (_out, changed) =
            js_compiler::compile_js_for_safari15(plain, "https://example.com/a.js", false)
                .expect("plain classic script");
        assert!(!changed, "Safari 15 compatible classic script should report changed=false");
    }

    #[test]
    fn lightningcss_lowers_container_media_ranges_colormix_lightdark_nesting_and_rebases_urls() {
        let css = r#"
            @container window (360px <= width < 540px) {
              .shell {
                color: light-dark(#111111, #eeeeee);
                background: color-mix(in srgb, #ffffff 80%, #000000);
                height: 100dvh;
                width: 50cqw;
                overflow: clip;
                background-image: url("../img/bg.png");
                &:hover {
                  color: oklch(0.62 0.19 260);
                }
              }
            }
            @media (width >= 768px) {
              .tip[popover]:popover-open {
                display: block;
                border-color: color-mix(in srgb, var(--hx-acc) 12%, transparent);
                background-color: color-mix(in srgb, var(--hx-ink) 15%, var(--hx-card));
              }
            }
        "#;

        let (out, changed) = css_compiler::compile_css_for_safari15(
            css,
            "https://api.hoody.com/auth/hub/assets/boot-D08Uvt4w.css",
        )
        .expect("CSS compile should succeed");

        assert!(changed);
        assert!(!out.contains("@container"), "@container size query lowered to @media");
        assert!(!out.contains("light-dark("), "light-dark() lowered by LightningCSS");
        assert!(!out.contains("color-mix("), "color-mix() lowered to static color by LightningCSS");
        assert!(!out.contains("oklch("), "oklch() lowered to rgb/lab fallback by LightningCSS");
        assert!(out.contains("min-width") && out.contains("max-width"), "media range lowered to Level 3 min/max-width");
        assert!(!out.contains("(not ("), "Safari 16.4+ media (not (...)) must be lowered for Safari 15");
        assert!(out.contains("539.98px"), "strict < 540px upper bound lowered to max-width: 539.98px");
        assert!(out.contains("https://api.hoody.com/auth/hub/img/bg.png"), "relative url() rebased");
        assert!(out.contains("var(--slf-dvh"), "100dvh lowered");
        assert!(out.contains("50vw"), "50cqw lowered to 50vw");
        assert!(out.contains("overflow: hidden") || out.contains("overflow:hidden"));
        assert!(out.contains(".\\:popover-open"));
    }

    #[test]
    fn ffi_roundtrip_allocates_and_frees_cleanly() {
        let js = b"export const v = 123;";
        let url = b"https://example.com/mod.js";
        unsafe {
            let res = slf_compile_js(
                js.as_ptr() as *const c_char,
                js.len(),
                url.as_ptr() as *const c_char,
                url.len(),
                true,
            );
            assert!(res.ok);
            assert!(!res.data.is_null());
            let out_str = CStr::from_ptr(res.data).to_str().unwrap();
            assert!(out_str.contains("__slf_exports"));
            assert_eq!(out_str.len(), res.len);
            slf_free_result(res);
        }
    }
}
