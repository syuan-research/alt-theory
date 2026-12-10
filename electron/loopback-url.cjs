function isLoopbackWebUrl(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return ["http:", "https:"].includes(protocol) && ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  } catch {
    return false;
  }
}

module.exports = { isLoopbackWebUrl };
