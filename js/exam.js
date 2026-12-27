/**
 * Bootstrap mỏng cho Phòng thi (web_app/exam.html)
 */
document.addEventListener('DOMContentLoaded', function () {
  var initialView = (document.body && document.body.dataset && document.body.dataset.initialView) || 'exam';
  if (window.SpaApp && typeof window.SpaApp.init === 'function') {
    window.SpaApp.init({
      rootSelector: '#app-root',
      initialView: initialView,
      isStandalone: false
    });
  }
});
