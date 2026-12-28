(function () {
  "use strict";
  var s = document.currentScript;
  var horas = Number(s && s.getAttribute("data-horas")) || 48;
  var t = document.getElementById("ultima");
  var aviso = document.getElementById("aviso-viejo");
  if (t && aviso) {
    var f = Date.parse(t.getAttribute("datetime") || "");
    if (!isNaN(f) && Date.now() - f > horas * 3600000) aviso.hidden = false;
  }
  // Si se llega por un enlace a un hito o una fase, se abre lo que haga falta para verlo.
  function abrirDestino() {
    var id = decodeURIComponent(location.hash.slice(1));
    if (!id) return;
    var el = document.getElementById(id);
    if (!el) return;
    var p = el;
    while (p) { if (p.tagName === "DETAILS") p.open = true; p = p.parentElement; }
    var propio = el.querySelector("details");
    if (propio) propio.open = true;
    el.scrollIntoView();
  }
  window.addEventListener("hashchange", abrirDestino);
  abrirDestino();
})();
