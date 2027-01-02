// No Google network dependency in the synthetic browser suite. The real
// production build still uses Next's normal font pipeline.
module.exports = new Proxy({}, {
  get(_target, url) {
    const family = String(url).includes("Geist+Mono") ? "Geist Mono" : "Geist";
    return "@font-face { font-family: '" + family + "'; font-style: normal; font-weight: 100 900; src: local('Arial'); }";
  },
});
