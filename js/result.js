/**
 * Bootstrap mỏng cho Trang Kết quả (web_app/result.html)
 */
document.addEventListener('DOMContentLoaded', function () {
  var initialView = (document.body && document.body.dataset && document.body.dataset.initialView) || 'result';
  if (window.SpaApp && typeof window.SpaApp.init === 'function') {
    window.SpaApp.init({
      rootSelector: '#app-root',
      initialView: initialView,
      isStandalone: false
    });
  }
});
