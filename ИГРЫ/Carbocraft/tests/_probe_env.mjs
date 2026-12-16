globalThis.window = globalThis;
window.innerWidth = 1280; window.innerHeight = 800; window.devicePixelRatio = 1;
window.matchMedia = () => ({ matches: false, addEventListener() {} });
window.requestAnimationFrame = () => 1;
window.addEventListener = window.addEventListener || (()=>{});
