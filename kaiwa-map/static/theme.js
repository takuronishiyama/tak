// 配色の切り替え。既定は暗い配色で、選んだ配色は3つの画面（地図・ダッシュボード・話題一覧）で共有する。
(function () {
  let cur = "dark";
  const read = () => { try { cur = localStorage.getItem("kaiwa-theme") === "light" ? "light" : "dark"; } catch (e) {} };
  const apply = () => {
    document.documentElement.dataset.theme = cur;
    window.dispatchEvent(new Event("kaiwa-theme"));
  };
  read(); apply();
  window.addEventListener("storage", e => { if (e.key === "kaiwa-theme") { read(); apply(); } });
  window.kaiwaTheme = {
    get: () => cur,
    toggle() {
      cur = cur === "dark" ? "light" : "dark";
      try { localStorage.setItem("kaiwa-theme", cur); } catch (e) {}
      apply();
    },
  };
})();
