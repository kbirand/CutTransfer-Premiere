/*
 * Minimal CSInterface — just enough to call ExtendScript from the panel.
 * (Replaceable with Adobe's full CSInterface.js; only evalScript is used.)
 */
function CSInterface() {}

CSInterface.prototype.evalScript = function (script, callback) {
    callback = callback || function () {};
    window.__adobe_cep__.evalScript(script, callback);
};
