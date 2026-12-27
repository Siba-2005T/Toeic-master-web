/**
 * Bootstrap mỏng cho Dashboard (web_app/index.html)
 */
document.addEventListener('DOMContentLoaded', function () {
  var initialView = (document.body && document.body.dataset && document.body.dataset.initialView) || 'dashboard';
  if (window.SpaApp && typeof window.SpaApp.init === 'function') {
    window.SpaApp.init({
      rootSelector: '#app-root',
      initialView: initialView,
      isStandalone: false
    });
  }
});
