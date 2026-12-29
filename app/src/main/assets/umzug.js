/* Umzug zu Google Play: bittet um die Google-Adresse, bis „Adresse geschickt“ eingeschaltet ist (Erinnerung: Umzug.java) */
(() => {
  const MAIL = 'challengerhellcat727@gmail.com';
  const TEXT = 'Hallo Chris,\n\nich nutze BoardWerk und möchte auch später Updates über den Play Store bekommen.\n\nMeine Google-E-Mail-Adresse (die aus dem Play Store): ';
  const sent = () => !!(N && N.moveSent && N.moveSent());
  const hint = on => on ? 'BoardWerk erinnert dich nicht mehr daran.' : 'Bis dahin erinnert dich BoardWerk alle zwei Tage.';
  function openMove() {
    const s = sent();
    openSheet('BoardWerk kommt in den Play Store', '<p>Chris bringt seine Apps nach und nach zu Google Play, später auch BoardWerk. Im Moment ändert sich für dich nichts: Updates kommen weiter wie bisher.</p>' +
      '<div class="sec-t">1 · Adresse schicken</div><p>Damit du nach dem Umzug weiter Updates bekommst, braucht Chris die E-Mail-Adresse, mit der du im Play Store angemeldet bist. Er trägt sie dort als Tester ein.</p>' +
      '<p>Hast du sie ihm schon für eine andere seiner Apps geschickt, schalte einfach „Adresse geschickt“ ein.</p>' +
      '<button class="btn solid wide" data-mv="mail">Adresse per E-Mail schicken</button><button class="btn wide" data-mv="share">Per WhatsApp oder anders schicken</button>' +
      '<label class="set" style="margin-top:8px"><div class="l">Adresse geschickt<small id="mvHint">' + hint(s) + '</small></div><span class="sw"><input type="checkbox" id="mvSent" ' + (s ? 'checked' : '') + '><span></span></span></label>' +
      '<div class="sec-t">2 · Updates weiter installieren</div><p>Sobald BoardWerk im Play Store ist, kommt hier ein Update, das dir den Wechsel Schritt für Schritt zeigt.</p>' +
      '<p class="muted" style="font-size:12.5px;margin-top:18px">Du findest das jederzeit unter Einstellungen → Updates.</p>');
    $('#sheet .sheet-in').scrollTop = 0;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-mv]'); if (!b) return;
    if (b.dataset.mv === 'open') return openMove();
    if (!N) return;
    if (b.dataset.mv === 'share') return N.share('Adresse an Chris schicken', TEXT);
    if (!N.mail(MAIL, 'BoardWerk: Adresse für den Play Store', TEXT)) toast('Keine E-Mail-App gefunden – bitte an ' + MAIL + ' schreiben');
  });
  document.addEventListener('change', e => {
    if (e.target.id !== 'mvSent' || !N) return;
    e.stopPropagation(); N.setMoveSent(e.target.checked); $('#mvHint').textContent = hint(e.target.checked);
  }, true);
  // Bei jedem Start einmal, sobald Startanimation, Neuigkeiten und Update-Fenster zu sind
  const t0 = Date.now(), iv = setInterval(() => {
    if (sent() || Date.now() - t0 > 90000) return clearInterval(iv);
    if ($('#splash') || document.hidden || ['#news', '#upd', '#sheet', '#fb', '#ask', '#scan', '#detail'].some(s => $(s) && !$(s).hidden)) return;
    clearInterval(iv); openMove();
  }, 700);
})();
