import type { LoadedArchive } from "./archive.js";
import type { AssetEntry } from "./manifest-types.js";

/** Check the presence of declared resources. This is not a WCAG audit. */
export function accessibilitySummary(archive: LoadedArchive, host: HTMLElement) {
  const info = archive.manifest.document.accessibility;
  if (!info) return "";
  const lines = [info.summary];
  if (info.content_warnings?.length) lines.push("Content warnings — " + info.content_warnings.join(", "));
  if (info.hazards?.length) lines.push("Hazards — " + info.hazards.join(", "));
  if (info.features?.length) lines.push("Accessibility features — " + info.features.join(", "));
  if (info.api_compliance?.length) {
    const assets: AssetEntry[] = Object.values(archive.manifest.assets ?? {}).flat();
    const present = (path?: string) => path && (archive.paths ?? archive.entries).has(path);
    const evidence = new Map<string, unknown>([
      ["captions", assets.some(a => a.captions?.some(c => present(c.path))) ||
        host.querySelector('track[kind="captions"][src]')],
      ["transcript", assets.some(a => present(a.transcript ?? a.accessibility?.transcript))],
      ["long-description", assets.some(a => a.accessibility?.long_description || present(a.accessibility?.long_description_path))],
      ["audio-description", assets.some(a => present(a.accessibility?.audio_description_track))],
      ["sign-language", assets.some(a => present(a.accessibility?.sign_language_track))],
      ["sonification", assets.some(a => present(a.accessibility?.sonification))],
      ["tactile-alternative", assets.some(a => present(a.accessibility?.tactile_alternative))],
      ["mathml", assets.some(a => a.accessibility?.mathml)],
      ["structural-navigation", host.querySelector("h1,h2,h3,h4,h5,h6,nav")],
    ]);
    const missing = info.features?.filter(feature => !evidence.get(feature));
    lines.push("Author claims (unverified) — " + info.api_compliance.join(", "));
    if (!info.features?.length) lines.push("No supporting features declared.");
    else if (missing?.length) lines.push("Features not confirmed — " + missing.join(", "));
  }
  return lines.filter(Boolean).join("\n");
}

/** Populate metadata via DOM APIs, with no HTML parsing of author-supplied text. */
export function decorateMedia(
  host: HTMLElement,
  archive: LoadedArchive,
  sources: ReadonlyMap<string, string>,
  resolve: (path: string) => string | null,
) {
  const doc = host.ownerDocument;
  const language = archive.activeLocale ?? archive.manifest.document.language;
  for (const media of host.querySelectorAll("img,video,audio")) {
    const path = media.getAttribute("data-mdz-src") ?? sources.get(media.getAttribute("src") ?? "");
    const asset = path && archive.assets?.get(path);
    if (!asset) continue;
    const accessibility = asset.accessibility;
    const image = media.tagName.toLowerCase() === "img";
    if (image) {
      if (!media.getAttribute("alt")?.trim() && media.getAttribute("role") !== "presentation") {
        const alt = asset.alt_text ?? asset.description ?? asset.title;
        if (alt) media.setAttribute("alt", alt);
      }
    } else {
      const captions = [...asset.captions ?? []];
      if (accessibility?.extended_descriptions) {
        captions.push({ path: accessibility.extended_descriptions, kind: "descriptions", language });
      }
      const preferred = captions.find(c => language && c.language?.toLowerCase() === language.toLowerCase()) ??
        captions.find(c => c.default);
      for (const caption of captions) {
        const track = doc.createElement("track");
        track.setAttribute("kind", caption.kind ?? "captions");
        track.setAttribute("srclang", caption.language ?? language ?? "und");
        track.setAttribute("label", caption.label ?? caption.language ?? "Captions");
        if (caption === preferred) track.setAttribute("default", "");
        if (archive.loadAsset) track.setAttribute("data-mdz-src", caption.path);
        else {
          const url = resolve(caption.path);
          if (!url) continue;
          track.setAttribute("src", url);
        }
        media.append(track);
      }
    }
    const inline = image && accessibility?.long_description;
    const file = image ? accessibility?.long_description_path : accessibility?.transcript ?? asset.transcript;
    if (!inline && !file) continue;
    const details = doc.createElement("details");
    const summary = doc.createElement("summary");
    summary.textContent = image ? "Long description" : "Transcript";
    const body = doc.createElement("div");
    body.className = "mdz-description";
    details.append(summary, body);
    (media.closest("p,figure") ?? media).after(details);
    if (inline) body.textContent = inline;
    else if (file) {
      const show = () => {
        const bytes = archive.entries.get(file);
        body.textContent = bytes ? new TextDecoder().decode(bytes) : "Text unavailable.";
      };
      if (!archive.loadAsset || archive.entries.has(file)) show();
      else details.addEventListener("toggle", () => {
        body.textContent = "Loading…";
        archive.loadAsset!(file).then(show, () => { body.textContent = "Text failed verification."; });
      }, { once: true });
    }
  }
}
