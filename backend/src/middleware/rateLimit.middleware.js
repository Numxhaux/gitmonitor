const createRateLimiter = ({
  windowMs = 60_000,
  maxRequests = 25,
  message = "Too many AI requests; wait a moment before trying again.",
} = {}) => {
  const buckets = new Map();

  return (req, res, next) => {
    const key = String(req.user?.user_id || req.ip || "anonymous");
    const now = Date.now();
    const cutoff = now - windowMs;

    const existing = buckets.get(key) || [];
    const recent = existing.filter((timestamp) => timestamp > cutoff);

    if (recent.length >= maxRequests) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.setHeader("X-RateLimit-Limit", String(maxRequests));
      res.setHeader("X-RateLimit-Remaining", "0");
      return res.status(429).json({ message });
    }

    recent.push(now);
    buckets.set(key, recent);

    // Opportunistically prune stale entries to keep memory bounded.
    if (buckets.size > 500) {
      for (const [entryKey, timestamps] of buckets.entries()) {
        if (!timestamps.some((ts) => ts > cutoff)) {
          buckets.delete(entryKey);
        }
      }
    }

    res.setHeader("X-RateLimit-Limit", String(maxRequests));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, maxRequests - recent.length)));
    return next();
  };
};

module.exports = {
  createRateLimiter,
};
