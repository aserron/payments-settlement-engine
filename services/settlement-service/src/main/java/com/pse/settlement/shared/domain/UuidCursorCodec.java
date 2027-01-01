package com.pse.settlement.shared.domain;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.UUID;

/**
 * Encodes and decodes opaque base64url UUIDv7 pagination cursors.
 */
public final class UuidCursorCodec {

    private UuidCursorCodec() {}

    public static String encode(UUID id) {
        String json = "{\"id\":\"" + id + "\"}";
        return Base64.getUrlEncoder()
                .withoutPadding()
                .encodeToString(json.getBytes(StandardCharsets.UTF_8));
    }

    public static UUID decode(String cursor) {
        if (cursor == null || cursor.isBlank()) {
            return null;
        }
        try {
            String raw = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.UTF_8);
            String prefix = "{\"id\":\"";
            String suffix = "\"}";
            if (!raw.startsWith(prefix) || !raw.endsWith(suffix)) {
                throw new IllegalArgumentException("invalid cursor shape");
            }
            String uuidStr = raw.substring(prefix.length(), raw.length() - suffix.length());
            return UUID.fromString(uuidStr);
        } catch (IllegalArgumentException ex) {
            throw DomainException.badRequest("INVALID_CURSOR", "Pagination cursor is malformed.");
        }
    }
}
