/* Loads Google AdSense once and fills each slot (kept in a file so the page needs no inline script). */
(function () {
  if (window.lexaAds) return;
  window.lexaAds = true;
  var slots = document.querySelectorAll('ins.adsbygoogle');
  if (!slots.length) return;
  var s = document.createElement('script');
  s.async = true;
  s.crossOrigin = 'anonymous';
  s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + encodeURIComponent(slots[0].getAttribute('data-ad-client'));
  document.head.appendChild(s);
  slots.forEach(function () { (window.adsbygoogle = window.adsbygoogle || []).push({}); });
})();
