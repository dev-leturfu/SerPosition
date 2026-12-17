// SerPosition – page de vérification Google (captcha) ou de choix des cookies.
// Prévient le moteur pour qu'il mette la vérification en pause et affiche l'onglet.
(() => {
  'use strict';
  const kind = location.hostname.startsWith('consent.') ? 'consent' : 'captcha';
  chrome.runtime.sendMessage({ type: 'blocked', kind }).catch(() => {});
})();
