import { onLanguageChange, t } from "./i18n";
import { createMusic } from "./music";

export function bindMusicControls() {
  const quick = document.getElementById("timeline-music")!;
  const toggle = document.getElementById("music-toggle")!;
  const slider = document.getElementById("music-volume") as HTMLInputElement;
  const level = document.getElementById("music-level")!;
  const status = document.getElementById("music-status")!;
  let enabled = true;
  let lastVolume = slider.valueAsNumber;
  let failed = false;
  try {
    enabled = localStorage.getItem("ronda-music") !== "0";
    const saved = Number(localStorage.getItem("ronda-music-volume"));
    if (Number.isInteger(saved) && saved > 0 && saved <= 100) lastVolume = saved;
  } catch { /* Private browsing can block preferences. */ }

  const save = () => {
    try {
      localStorage.setItem("ronda-music", enabled ? "1" : "0");
      localStorage.setItem("ronda-music-volume", String(lastVolume));
    } catch { /* Keep the setting for this visit. */ }
  };
  const refresh = () => {
    for (const button of [quick, toggle]) button.setAttribute("aria-pressed", String(enabled));
    quick.title = t(enabled ? "Silenciar la música" : "Activar la música");
    slider.valueAsNumber = enabled ? lastVolume : 0;
    level.textContent = slider.value + "%";
    status.textContent = failed ? t("No se pudo iniciar el audio. Pulsa Música para intentarlo de nuevo.") : "";
  };
  const music = createMusic(() => {
    // A temporary device failure should not overwrite the user's preference.
    enabled = false;
    failed = true;
    refresh();
  });
  music.setVolume(lastVolume / 100);
  refresh();
  onLanguageChange(refresh);

  const change = (on: boolean) => {
    failed = false;
    enabled = on;
    music.setEnabled(on);
    refresh();
  };
  for (const button of [quick, toggle]) button.addEventListener("click", () => {
    change(!enabled);
    if (!failed) save();
  });
  slider.addEventListener("input", () => {
    const value = slider.valueAsNumber;
    if (value) {
      lastVolume = value;
      music.setVolume(value / 100);
    }
    change(value > 0);
  });
  slider.addEventListener("change", () => { if (!failed) save(); });

  // Allocate nothing on first paint or on a muted visit. The mute button
  // itself can be the first interaction, so let it handle that tap alone.
  const unlock = (event: Event) => {
    if (!enabled || !event.isTrusted || (event.target as Element)?.closest?.("#timeline-music, .music-controls")) return;
    music.setEnabled(true);
  };
  document.addEventListener("pointerup", unlock, { passive: true });
  document.addEventListener("keydown", unlock);
  document.addEventListener("click", unlock);
  return music;
}
