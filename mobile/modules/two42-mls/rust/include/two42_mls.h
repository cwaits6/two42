#ifndef TWO42_MLS_H
#define TWO42_MLS_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// Runs one operation. The reply is a status byte and then its fields; hand
// it back to two42_mls_free with the length written to out_len.
uint8_t *two42_mls_call(uint32_t op, const uint8_t *input, size_t input_len, size_t *out_len);

void two42_mls_free(uint8_t *reply, size_t len);

#ifdef __cplusplus
}
#endif

#endif
