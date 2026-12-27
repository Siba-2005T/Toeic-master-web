/**
 * Bootstrap mỏng cho Trang Xem lại (web_app/review.html)
 */
document.addEventListener('DOMContentLoaded', function () {
  var initialView = (document.body && document.body.dataset && document.body.dataset.initialView) || 'review';
  if (window.SpaApp && typeof window.SpaApp.init === 'function') {
    window.SpaApp.init({
      rootSelector: '#app-root',
      initialView: initialView,
      isStandalone: false
    });
  }
});
