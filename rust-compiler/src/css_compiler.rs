use lightningcss::stylesheet::{MinifyOptions, ParserFlags, ParserOptions, PrinterOptions, StyleSheet};
use lightningcss::targets::{Browsers, Targets};
use url::Url;

fn needs_css_transform(css: &str, base_url: &str) -> bool {
    let has_url_to_rebase = !base_url.is_empty() && css.contains("url(");
    has_url_to_rebase
        || css.contains("@container")
        || css.contains("@media")
        || css.contains("@layer")
        || css.contains("@scope")
        || css.contains("light-dark(")
        || css.contains("color-mix(")
        || css.contains("oklch(")
        || css.contains("oklab(")
        || css.contains("lch(")
        || css.contains("lab(")
        || css.contains("hwb(")
        || css.contains("dvh")
        || css.contains("svh")
        || css.contains("lvh")
        || css.contains("cqw")
        || css.contains("cqh")
        || css.contains("cqi")
        || css.contains("cqb")
        || css.contains(":popover-open")
        || css.contains("clip")
        || css.contains('&')
}

fn adjust_css_length_delta(raw_val: &str, delta_px: f64) -> String {
    let trimmed = raw_val.trim();
    let mut num_end = 0;
    let bytes = trimmed.as_bytes();
    let mut seen_dot = false;
    while num_end < bytes.len() {
        if bytes[num_end].is_ascii_digit() {
            num_end += 1;
        } else if bytes[num_end] == b'.' && !seen_dot {
            seen_dot = true;
            num_end += 1;
        } else {
            break;
        }
    }
    if num_end == 0 {
        return trimmed.to_string();
    }
    let Ok(num) = trimmed[..num_end].parse::<f64>() else {
        return trimmed.to_string();
    };
    let unit = trimmed[num_end..].trim().to_ascii_lowercase();
    let px = match unit.as_str() {
        "px" => num,
        "rem" | "em" => num * 16.0,
        _ => return trimmed.to_string(),
    };
    let adjusted = (px + delta_px).max(0.0);
    let rounded = (adjusted * 100.0).round() / 100.0;
    if (rounded - rounded.trunc()).abs() < 1e-6 {
        format!("{}px", rounded as i64)
    } else {
        format!("{rounded}px")
    }
}

/// Evaluates simple `calc(48rem - .02px)` inside `@media` / `@container` preludes because Safari 15
/// rejects `calc()` inside media feature expressions.
fn eval_simple_media_calc(prelude: &str) -> String {
    let lower = prelude.to_ascii_lowercase();
    if !lower.contains("calc(") {
        return prelude.to_string();
    }
    let mut out = String::with_capacity(prelude.len());
    let bytes = prelude.as_bytes();
    let len = bytes.len();
    let mut i = 0;
    while i < len {
        if i + 5 <= len
            && prelude.is_char_boundary(i + 5)
            && prelude[i..i + 5].eq_ignore_ascii_case("calc(")
        {
            let mut depth = 1usize;
            let mut j = i + 5;
            while j < len && depth > 0 {
                if bytes[j] == b'(' {
                    depth += 1;
                } else if bytes[j] == b')' {
                    depth -= 1;
                }
                j += 1;
            }
            if depth == 0 {
                let expr = prelude[i + 5..j - 1].trim();
                if let Some(px_str) = try_eval_two_term_calc(expr) {
                    out.push_str(&px_str);
                    i = j;
                    continue;
                }
            }
        }
        let ch = prelude[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn parse_px_or_rem(term: &str) -> Option<f64> {
    let t = term.trim();
    if let Some(n) = t.strip_suffix("px").or_else(|| t.strip_suffix("PX")) {
        n.trim().parse::<f64>().ok()
    } else if let Some(n) = t.strip_suffix("rem").or_else(|| t.strip_suffix("REM")) {
        n.trim().parse::<f64>().ok().map(|v| v * 16.0)
    } else if let Some(n) = t.strip_suffix("em").or_else(|| t.strip_suffix("EM")) {
        n.trim().parse::<f64>().ok().map(|v| v * 16.0)
    } else {
        None
    }
}

fn try_eval_two_term_calc(expr: &str) -> Option<String> {
    for (idx, ch) in expr.char_indices().skip(1) {
        if ch == '+' || ch == '-' {
            let lhs = parse_px_or_rem(&expr[..idx])?;
            let rhs = parse_px_or_rem(&expr[idx + 1..])?;
            let val = if ch == '+' { lhs + rhs } else { lhs - rhs }.max(0.0);
            let rounded = (val * 100.0).round() / 100.0;
            return Some(format!("{rounded}px"));
        }
    }
    None
}

/// Rewrites Media Queries Level 4 `(not (min-width: 540px))` and `@media not (min-width: 540px)`
/// emitted by LightningCSS for strict `<` / `>` bounds into Safari 15 Level 3 `(max-width: 539.98px)`.
fn rewrite_safari15_media_not_clauses(prelude: &str) -> String {
    let mut s = eval_simple_media_calc(prelude);

    // 1. Replace `(not (min-width: VAL))` / `(not (max-width: VAL))` / `(not (min-height: VAL))` / `(not (max-height: VAL))`
    loop {
        let lower = s.to_ascii_lowercase();
        let Some(pos) = lower.find("(not (") else {
            break;
        };
        let inner_start = pos + 6;
        let Some(rel_end) = s[inner_start..].find("))") else {
            break;
        };
        let inner = s[inner_start..inner_start + rel_end].trim();
        let replacement = convert_negated_min_max_feature(inner)
            .unwrap_or_else(|| "(min-width: 0px)".to_string());
        s.replace_range(pos..inner_start + rel_end + 2, &replacement);
    }

    // 2. Top-level `@media not (min-width: VAL)` -> `@media (max-width: VAL - 0.02px)` (or `not all and (...)`)
    let trimmed = s.trim_start();
    let ws_prefix_len = s.len() - trimmed.len();
    if trimmed.len() > 5 && trimmed[..5].eq_ignore_ascii_case("not (") {
        if let Some(close_idx) = trimmed[4..].find(')') {
            let inner = trimmed[5..4 + close_idx].trim();
            let rest = &trimmed[4 + close_idx + 1..];
            let repl = convert_negated_min_max_feature(inner)
                .unwrap_or_else(|| format!("not all and ({inner})"));
            s = format!("{}{}{}", &s[..ws_prefix_len], repl, rest);
        }
    }

    s
}

fn convert_negated_min_max_feature(inner: &str) -> Option<String> {
    let colon = inner.find(':')?;
    let prop = inner[..colon].trim().to_ascii_lowercase();
    let val = inner[colon + 1..].trim();
    match prop.as_str() {
        "min-width" => Some(format!("(max-width: {})", adjust_css_length_delta(val, -0.02))),
        "max-width" => Some(format!("(min-width: {})", adjust_css_length_delta(val, 0.02))),
        "min-height" => Some(format!("(max-height: {})", adjust_css_length_delta(val, -0.02))),
        "max-height" => Some(format!("(min-height: {})", adjust_css_length_delta(val, 0.02))),
        _ => None,
    }
}

fn is_size_container_prelude(prelude: &str) -> Option<String> {
    let trimmed = prelude.trim();
    let open_paren = trimmed.find('(')?;
    let cond = eval_simple_media_calc(trimmed[open_paren..].trim());
    let lower = cond.to_ascii_lowercase();
    if lower.starts_with("style(") {
        return None;
    }
    let has_dim = lower.contains("width")
        || lower.contains("height")
        || lower.contains("inline-size")
        || lower.contains("block-size")
        || lower.contains("aspect-ratio")
        || lower.contains("orientation");
    if !has_dim {
        return None;
    }
    // Normalize logical container axes to physical media axes before LightningCSS range lowering
    let normalized = replace_ascii_ident_ci(&cond, "inline-size", "width");
    let normalized = replace_ascii_ident_ci(&normalized, "block-size", "height");
    Some(normalized)
}

fn is_ident_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'-' || b == b'_'
}

fn replace_ascii_ident_ci(input: &str, needle_lower: &str, replacement: &str) -> String {
    let bytes = input.as_bytes();
    let nlen = needle_lower.len();
    if bytes.len() < nlen {
        return input.to_string();
    }
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if i + nlen <= bytes.len()
            && input.is_char_boundary(i)
            && input.is_char_boundary(i + nlen)
            && input[i..i + nlen].eq_ignore_ascii_case(needle_lower)
            && (i == 0 || !is_ident_byte(bytes[i - 1]))
            && (i + nlen == bytes.len() || !is_ident_byte(bytes[i + nlen]))
        {
            out.push_str(replacement);
            i += nlen;
        } else {
            let ch = input[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

/// String/comment-aware pre-pass:
/// 1. Converts `@container [name] (<size-query>) {` -> `@media (<size-query>) {` so LightningCSS
///    subsequently lowers range comparisons (`360px <= width < 540px`) for Safari 15.
/// 2. Rewrites `:popover-open` -> `.\:popover-open`.
fn prepass_container_and_popover(css: &str) -> String {
    let bytes = css.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len + 64);
    let mut i = 0;

    while i < len {
        // CSS comment
        if i + 1 < len && bytes[i] == b'/' && bytes[i + 1] == b'*' {
            let start = i;
            i += 2;
            while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(len);
            out.push_str(&css[start..i]);
            continue;
        }

        // CSS string
        if bytes[i] == b'"' || bytes[i] == b'\'' {
            let quote = bytes[i];
            let start = i;
            i += 1;
            while i < len {
                if bytes[i] == b'\\' {
                    i = (i + 2).min(len);
                    continue;
                }
                if bytes[i] == quote {
                    i += 1;
                    break;
                }
                i += 1;
            }
            out.push_str(&css[start..i]);
            continue;
        }

        // `@container` rule header
        if bytes[i] == b'@'
            && i + 10 <= len
            && css.is_char_boundary(i + 10)
            && css[i..i + 10].eq_ignore_ascii_case("@container")
            && (i + 10 == len || !is_ident_byte(bytes[i + 10]))
        {
            let mut j = i + 10;
            while j < len && bytes[j] != b'{' && bytes[j] != b';' {
                if bytes[j] == b'"' || bytes[j] == b'\'' {
                    let q = bytes[j];
                    j += 1;
                    while j < len {
                        if bytes[j] == b'\\' {
                            j = (j + 2).min(len);
                            continue;
                        }
                        if bytes[j] == q {
                            j += 1;
                            break;
                        }
                        j += 1;
                    }
                } else {
                    j += 1;
                }
            }
            if j < len && bytes[j] == b'{' {
                let prelude = &css[i + 10..j];
                if let Some(media_cond) = is_size_container_prelude(prelude) {
                    out.push_str("@media ");
                    out.push_str(&media_cond);
                    out.push_str(" {");
                    i = j + 1;
                    continue;
                }
            }
        }

        // `@media` rule header: evaluate `calc(48rem - .02px)` before LightningCSS parses media ranges
        if bytes[i] == b'@'
            && i + 6 <= len
            && css.is_char_boundary(i + 6)
            && css[i..i + 6].eq_ignore_ascii_case("@media")
            && (i + 6 == len || !is_ident_byte(bytes[i + 6]))
        {
            let mut j = i + 6;
            while j < len && bytes[j] != b'{' && bytes[j] != b';' {
                j += 1;
            }
            if j < len && bytes[j] == b'{' {
                let prelude = eval_simple_media_calc(&css[i + 6..j]);
                out.push_str("@media");
                out.push_str(&prelude);
                out.push('{');
                i = j + 1;
                continue;
            }
        }

        // `:popover-open` pseudo-class -> `.\:popover-open`
        if bytes[i] == b':'
            && i + 13 <= len
            && css.is_char_boundary(i + 13)
            && &css[i..i + 13] == ":popover-open"
            && (i == 0 || bytes[i - 1] != b'\\')
            && (i + 13 == len || !is_ident_byte(bytes[i + 13]))
        {
            out.push_str(".\\:popover-open");
            i += 13;
            continue;
        }

        let ch = css[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    out
}

/// String/comment-aware post-pass for Safari 15 layout units, `overflow: clip`, and relative `url(...)` rebasing.
fn postpass_units_overflow_and_urls(css: &str, base_url: &str) -> String {
    let parsed_base = if base_url.is_empty() {
        None
    } else {
        Url::parse(base_url).ok()
    };

    let bytes = css.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len + 128);
    let mut i = 0;

    while i < len {
        // Comment
        if i + 1 < len && bytes[i] == b'/' && bytes[i + 1] == b'*' {
            let start = i;
            i += 2;
            while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(len);
            out.push_str(&css[start..i]);
            continue;
        }

        // String
        if bytes[i] == b'"' || bytes[i] == b'\'' {
            let q = bytes[i];
            let start = i;
            i += 1;
            while i < len {
                if bytes[i] == b'\\' {
                    i = (i + 2).min(len);
                    continue;
                }
                if bytes[i] == q {
                    i += 1;
                    break;
                }
                i += 1;
            }
            out.push_str(&css[start..i]);
            continue;
        }

        // `@media` post-pass: lower LightningCSS `(not (min-width: ...))` & `@media not (min-width: ...)` to Level 3 `max-width`
        if bytes[i] == b'@'
            && i + 6 <= len
            && css.is_char_boundary(i + 6)
            && css[i..i + 6].eq_ignore_ascii_case("@media")
            && (i + 6 == len || !is_ident_byte(bytes[i + 6]))
        {
            let mut j = i + 6;
            while j < len && bytes[j] != b'{' && bytes[j] != b';' {
                j += 1;
            }
            if j < len && bytes[j] == b'{' {
                let fixed_prelude = rewrite_safari15_media_not_clauses(&css[i + 6..j]);
                out.push_str("@media ");
                out.push_str(fixed_prelude.trim());
                out.push_str(" {");
                i = j + 1;
                continue;
            }
        }

        // Relative `url(...)` rebasing
        if let Some(ref base) = parsed_base {
            if i + 4 <= len
                && css.is_char_boundary(i + 4)
                && css[i..i + 4].eq_ignore_ascii_case("url(")
                && (i == 0 || !is_ident_byte(bytes[i - 1]))
            {
                let mut j = i + 4;
                while j < len && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j < len {
                    let quoted = if bytes[j] == b'"' || bytes[j] == b'\'' {
                        Some(bytes[j])
                    } else {
                        None
                    };
                    let url_start = if quoted.is_some() { j + 1 } else { j };
                    let mut k = url_start;
                    if let Some(q) = quoted {
                        while k < len {
                            if bytes[k] == b'\\' {
                                k = (k + 2).min(len);
                                continue;
                            }
                            if bytes[k] == q {
                                break;
                            }
                            k += 1;
                        }
                    } else {
                        while k < len && bytes[k] != b')' && !bytes[k].is_ascii_whitespace() {
                            k += 1;
                        }
                    }
                    let raw_ref = css[url_start..k].trim();
                    let mut close_paren = if quoted.is_some() && k < len { k + 1 } else { k };
                    while close_paren < len && bytes[close_paren].is_ascii_whitespace() {
                        close_paren += 1;
                    }
                    if close_paren < len && bytes[close_paren] == b')' {
                        let skip_rebase = raw_ref.is_empty()
                            || raw_ref.starts_with('#')
                            || raw_ref.starts_with("//")
                            || raw_ref.len() >= 5
                                && (raw_ref[..5].eq_ignore_ascii_case("data:")
                                    || raw_ref[..5].eq_ignore_ascii_case("blob:")
                                    || raw_ref[..5].eq_ignore_ascii_case("http:"))
                            || raw_ref.len() >= 6 && raw_ref[..6].eq_ignore_ascii_case("https:");
                        if !skip_rebase {
                            if let Ok(resolved) = base.join(raw_ref) {
                                let q_char = quoted.map(|b| b as char).unwrap_or('"');
                                out.push_str("url(");
                                out.push(q_char);
                                out.push_str(resolved.as_str());
                                out.push(q_char);
                                out.push(')');
                                i = close_paren + 1;
                                continue;
                            }
                        }
                    }
                }
            }
        }

        // `overflow: clip` / `overflow-x: clip` / `overflow-y: clip`
        if i + 8 <= len
            && css.is_char_boundary(i + 8)
            && css[i..i + 8].eq_ignore_ascii_case("overflow")
            && (i == 0 || !is_ident_byte(bytes[i - 1]))
        {
            let mut j = i + 8;
            if j + 2 <= len
                && bytes[j] == b'-'
                && (bytes[j + 1].eq_ignore_ascii_case(&b'x')
                    || bytes[j + 1].eq_ignore_ascii_case(&b'y'))
            {
                j += 2;
            }
            let prop_end = j;
            while j < len && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < len && bytes[j] == b':' {
                j += 1;
                while j < len && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j + 4 <= len
                    && css.is_char_boundary(j + 4)
                    && css[j..j + 4].eq_ignore_ascii_case("clip")
                    && (j + 4 == len || !is_ident_byte(bytes[j + 4]))
                {
                    out.push_str(&css[i..prop_end]);
                    out.push_str(": hidden");
                    i = j + 4;
                    continue;
                }
            }
        }

        // Viewport & container length units: `<number>(dvh|svh|lvh|cqw|cqi|cqh|cqb)`
        if bytes[i].is_ascii_digit()
            || (bytes[i] == b'.' && i + 1 < len && bytes[i + 1].is_ascii_digit())
        {
            let prev_is_ident = i > 0 && (is_ident_byte(bytes[i - 1]));
            if !prev_is_ident {
                let num_start = i;
                let mut j = i;
                let mut seen_dot = false;
                while j < len {
                    if bytes[j].is_ascii_digit() {
                        j += 1;
                    } else if bytes[j] == b'.' && !seen_dot {
                        seen_dot = true;
                        j += 1;
                    } else {
                        break;
                    }
                }
                if j + 3 <= len && css.is_char_boundary(j + 3) {
                    let unit = &css[j..j + 3];
                    let after_ok = j + 3 == len || (!is_ident_byte(bytes[j + 3]) && bytes[j + 3] != b'%');
                    if after_ok {
                        let num_str = &css[num_start..j];
                        if unit.eq_ignore_ascii_case("dvh")
                            || unit.eq_ignore_ascii_case("svh")
                            || unit.eq_ignore_ascii_case("lvh")
                        {
                            out.push_str("calc(var(--slf-dvh, 1vh) * ");
                            out.push_str(num_str);
                            out.push(')');
                            i = j + 3;
                            continue;
                        } else if unit.eq_ignore_ascii_case("cqw")
                            || unit.eq_ignore_ascii_case("cqi")
                        {
                            out.push_str(num_str);
                            out.push_str("vw");
                            i = j + 3;
                            continue;
                        } else if unit.eq_ignore_ascii_case("cqh")
                            || unit.eq_ignore_ascii_case("cqb")
                        {
                            out.push_str(num_str);
                            out.push_str("vh");
                            i = j + 3;
                            continue;
                        }
                    }
                }
            }
        }

        let ch = css[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    out
}

pub fn compile_css_for_safari15(css: &str, base_url: &str) -> Result<(String, bool), String> {
    if css.is_empty() || !needs_css_transform(css, base_url) {
        return Ok((css.to_string(), false));
    }

    let pre = prepass_container_and_popover(css);

    let targets = Targets {
        browsers: Some(Browsers {
            safari: Some(15 << 16),
            ios_saf: Some(15 << 16),
            ..Browsers::default()
        }),
        ..Targets::default()
    };

    let parser_opts = ParserOptions {
        filename: base_url.to_string(),
        flags: ParserFlags::NESTING
            | ParserFlags::CUSTOM_MEDIA
            | ParserFlags::DEEP_SELECTOR_COMBINATOR,
        error_recovery: true,
        ..ParserOptions::default()
    };

    let lowered = match StyleSheet::parse(&pre, parser_opts) {
        Ok(mut sheet) => {
            let _ = sheet.minify(MinifyOptions {
                targets,
                ..MinifyOptions::default()
            });
            match sheet.to_css(PrinterOptions {
                targets,
                minify: false,
                ..PrinterOptions::default()
            }) {
                Ok(printed) => printed.code,
                Err(_) => pre.clone(),
            }
        }
        Err(_) => pre.clone(),
    };

    let mut final_css = postpass_units_overflow_and_urls(&lowered, base_url);
    if final_css.contains("color-mix(") {
        final_css = lower_remaining_dynamic_color_mix(&final_css);
    }

    // Ensure LightningCSS `light-dark()` custom-property fallback always has default root toggles
    if final_css.contains("--lightningcss-light") {
        let root_header = ":root{color-scheme:light dark;--lightningcss-light:initial;--lightningcss-dark: ;}@media (prefers-color-scheme: dark){:root{--lightningcss-light: ;--lightningcss-dark:initial;}}\n";
        let mut with_header = String::with_capacity(root_header.len() + final_css.len());
        with_header.push_str(root_header);
        with_header.push_str(&final_css);
        final_css = with_header;
    }

    let changed = final_css != css;
    Ok((final_css, changed))
}

fn collect_simple_css_var_colors(css: &str) -> std::collections::HashMap<String, (u8, u8, u8, f64)> {
    let mut map = std::collections::HashMap::new();
    let bytes = css.as_bytes();
    let len = bytes.len();
    let mut i = 0;
    while i + 4 < len {
        if bytes[i] == b'-' && bytes[i + 1] == b'-' && (i == 0 || !is_ident_byte(bytes[i - 1])) {
            let start = i;
            i += 2;
            while i < len && is_ident_byte(bytes[i]) {
                i += 1;
            }
            let name = &css[start..i];
            while i < len && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < len && bytes[i] == b':' {
                i += 1;
                let val_start = i;
                while i < len && bytes[i] != b';' && bytes[i] != b'}' {
                    i += 1;
                }
                let raw_val = css[val_start..i].trim();
                if !map.contains_key(name) {
                    if let Some(rgba) = parse_static_css_color(raw_val) {
                        map.insert(name.to_string(), rgba);
                    }
                }
            }
        } else {
            i += 1;
        }
    }
    map
}

fn parse_static_css_color(s: &str) -> Option<(u8, u8, u8, f64)> {
    let t = s.trim();
    if t.eq_ignore_ascii_case("transparent") {
        return Some((0, 0, 0, 0.0));
    }
    if t.eq_ignore_ascii_case("black") {
        return Some((0, 0, 0, 1.0));
    }
    if t.eq_ignore_ascii_case("white") {
        return Some((255, 255, 255, 1.0));
    }
    if let Some(hex) = t.strip_prefix('#') {
        return match hex.len() {
            3 => {
                let r = u8::from_str_radix(&hex[0..1], 16).ok()? * 17;
                let g = u8::from_str_radix(&hex[1..2], 16).ok()? * 17;
                let b = u8::from_str_radix(&hex[2..3], 16).ok()? * 17;
                Some((r, g, b, 1.0))
            }
            6 => {
                let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
                let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
                let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
                Some((r, g, b, 1.0))
            }
            8 => {
                let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
                let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
                let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
                let a = u8::from_str_radix(&hex[6..8], 16).ok()? as f64 / 255.0;
                Some((r, g, b, a))
            }
            _ => None,
        };
    }
    let lower = t.to_ascii_lowercase();
    if (lower.starts_with("rgb(") || lower.starts_with("rgba(")) && lower.ends_with(')') {
        let open = lower.find('(')?;
        let inner = &t[open + 1..t.len() - 1];
        let parts: Vec<&str> = inner
            .split(|c: char| c == ',' || c == '/' || c.is_ascii_whitespace())
            .filter(|p| !p.is_empty())
            .collect();
        if parts.len() >= 3 {
            let r = parts[0].parse::<f64>().ok()?.clamp(0.0, 255.0) as u8;
            let g = parts[1].parse::<f64>().ok()?.clamp(0.0, 255.0) as u8;
            let b = parts[2].parse::<f64>().ok()?.clamp(0.0, 255.0) as u8;
            let a = if let Some(ap) = parts.get(3) {
                if let Some(pct) = ap.strip_suffix('%') {
                    (pct.parse::<f64>().ok()? / 100.0).clamp(0.0, 1.0)
                } else {
                    ap.parse::<f64>().ok()?.clamp(0.0, 1.0)
                }
            } else {
                1.0
            };
            return Some((r, g, b, a));
        }
    }
    None
}

fn resolve_color_arg(
    raw: &str,
    vars: &std::collections::HashMap<String, (u8, u8, u8, f64)>,
) -> Option<(u8, u8, u8, f64)> {
    let t = raw.trim();
    if let Some(c) = parse_static_css_color(t) {
        return Some(c);
    }
    if t.len() > 6 && t[..4].eq_ignore_ascii_case("var(") && t.ends_with(')') {
        let inner = &t[4..t.len() - 1];
        let mut parts = inner.splitn(2, ',');
        let var_name = parts.next()?.trim();
        if let Some(c) = vars.get(var_name) {
            return Some(*c);
        }
        if let Some(fb) = parts.next() {
            return resolve_color_arg(fb, vars);
        }
    }
    None
}

fn split_color_and_weight(arg: &str) -> (&str, Option<f64>) {
    let t = arg.trim();
    if let Some(no_pct) = t.strip_suffix('%') {
        if let Some(space_idx) = no_pct.rfind(|c: char| c.is_ascii_whitespace() || c == ')') {
            let split_at = if no_pct.as_bytes()[space_idx] == b')' {
                space_idx + 1
            } else {
                space_idx
            };
            let color_part = no_pct[..split_at].trim();
            let num_part = no_pct[split_at..].trim();
            if !color_part.is_empty() {
                if let Ok(pct) = num_part.parse::<f64>() {
                    return (color_part, Some((pct / 100.0).clamp(0.0, 1.0)));
                }
            }
        }
    }
    (t, None)
}

fn split_top_level_commas(s: &str) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut depth = 0usize;
    let mut start = 0usize;
    for (idx, ch) in s.char_indices() {
        match ch {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => {
                parts.push(s[start..idx].trim());
                start = idx + 1;
            }
            _ => {}
        }
    }
    parts.push(s[start..].trim());
    parts
}

/// Lowers remaining dynamic `color-mix(in ..., var(--a) P%, var(--b))` expressions that LightningCSS
/// could not statically fold because they reference CSS custom properties.
fn lower_remaining_dynamic_color_mix(css: &str) -> String {
    let vars = collect_simple_css_var_colors(css);
    let bytes = css.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        if i + 10 <= len
            && css.is_char_boundary(i + 10)
            && css[i..i + 10].eq_ignore_ascii_case("color-mix(")
            && (i == 0 || !is_ident_byte(bytes[i - 1]))
        {
            let mut depth = 1usize;
            let mut j = i + 10;
            while j < len && depth > 0 {
                if bytes[j] == b'(' {
                    depth += 1;
                } else if bytes[j] == b')' {
                    depth -= 1;
                }
                j += 1;
            }
            if depth == 0 {
                let inner = &css[i + 10..j - 1];
                let args = split_top_level_commas(inner);
                if args.len() >= 3 {
                    let (c1_str, w1_opt) = split_color_and_weight(args[1]);
                    let (c2_str, w2_opt) = split_color_and_weight(args[2]);
                    let w1 = match (w1_opt, w2_opt) {
                        (Some(a), Some(b)) if (a + b) > 0.0 => a / (a + b),
                        (Some(a), None) => a,
                        (None, Some(b)) => (1.0 - b).clamp(0.0, 1.0),
                        (None, None) => 0.5,
                        _ => 0.5,
                    };
                    let w2 = 1.0 - w1;
                    let alpha_scale = match (w1_opt, w2_opt) {
                        (Some(a), Some(b)) if (a + b) < 1.0 => (a + b).clamp(0.0, 1.0),
                        _ => 1.0,
                    };

                    if let (Some(c1), Some(c2)) = (
                        resolve_color_arg(c1_str, &vars),
                        resolve_color_arg(c2_str, &vars),
                    ) {
                        let out_a = (c1.3 * w1 + c2.3 * w2) * alpha_scale;
                        let denom = (c1.3 * w1 + c2.3 * w2).max(1e-6);
                        let r = ((c1.0 as f64 * c1.3 * w1 + c2.0 as f64 * c2.3 * w2) / denom)
                            .round()
                            .clamp(0.0, 255.0) as u8;
                        let g = ((c1.1 as f64 * c1.3 * w1 + c2.1 as f64 * c2.3 * w2) / denom)
                            .round()
                            .clamp(0.0, 255.0) as u8;
                        let b = ((c1.2 as f64 * c1.3 * w1 + c2.2 as f64 * c2.3 * w2) / denom)
                            .round()
                            .clamp(0.0, 255.0) as u8;
                        let a_round = (out_a * 1000.0).round() / 1000.0;
                        if (a_round - 1.0).abs() < 1e-4 {
                            out.push_str(&format!("rgb({r}, {g}, {b})"));
                        } else {
                            out.push_str(&format!("rgba({r}, {g}, {b}, {a_round})"));
                        }
                        i = j;
                        continue;
                    }

                    // Dynamic theme `var(--...)` fallback: never emit unsupported `color-mix()`!
                    let c1_trans = c1_str.eq_ignore_ascii_case("transparent");
                    let c2_trans = c2_str.eq_ignore_ascii_case("transparent");
                    let fallback = if c2_trans && w1 <= 0.35 {
                        let a_round = ((w1 * alpha_scale) * 1000.0).round() / 1000.0;
                        format!("rgba(128, 128, 128, {a_round})")
                    } else if c1_trans && w2 <= 0.35 {
                        let a_round = ((w2 * alpha_scale) * 1000.0).round() / 1000.0;
                        format!("rgba(128, 128, 128, {a_round})")
                    } else if c2_trans {
                        c1_str.to_string()
                    } else if c1_trans {
                        c2_str.to_string()
                    } else if w1 >= w2 {
                        c1_str.to_string()
                    } else {
                        c2_str.to_string()
                    };
                    out.push_str(&fallback);
                    i = j;
                    continue;
                }
            }
        }

        let ch = css[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    out
}
