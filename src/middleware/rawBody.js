// Captures the raw request body so webhook signatures can be verified
// against the exact bytes sent by the provider (re-serialized JSON would
// not match the HMAC/signature).
function rawBodySaver(req, res, buf) {
  req.rawBody = buf;
}

module.exports = { rawBodySaver };
