#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  char *data;       // Null-terminated UTF-8 output when ok == true; NULL on error
  size_t len;       // Byte length excluding null terminator
  char *error;      // Null-terminated UTF-8 error message when ok == false; NULL on success
  bool ok;
  bool changed;     // True if input required Safari 15 lowering (always true for ESM modules)
} SLFCompileResult;

SLFCompileResult slf_compile_js(
    const char *src_utf8,
    size_t src_len,
    const char *url_utf8,
    size_t url_len,
    bool is_module);

SLFCompileResult slf_compile_css(
    const char *css_utf8,
    size_t css_len,
    const char *base_url_utf8,
    size_t base_url_len);

void slf_free_result(SLFCompileResult res);

#ifdef __cplusplus
}
#endif
