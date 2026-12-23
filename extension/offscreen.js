// SerPosition – joue l'alerte sonore (trois notes courtes) à la demande du moteur.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'play-sound' || msg.target !== 'offscreen') return;
  try {
    const ctx = new AudioContext();
    const notes = [880, 660, 880];
    notes.forEach((freq, i) => {
      const t = ctx.currentTime + i * 0.22;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.21);
    });
    setTimeout(() => ctx.close(), 1200);
  } catch (e) { /* pas de sortie audio */ }
  sendResponse(true);
});
