/** Load the extension-local ESM component before mounting the viewer. */
async function main() {
  const host = document.getElementById("viewer-host");
  const fallback = document.getElementById("fallback-msg");
  try {
    await import("../vendor/mdz-viewer.js");
    if (!customElements.get("mdz-viewer")) throw new Error("Missing mdz-viewer registration");
  } catch (error) {
    console.error("Could not initialize the bundled MDZ viewer", error);
    fallback.textContent = "The viewer could not start. Reinstall the extension from a complete build.";
    return;
  }
  fallback.remove();

  const params = new URL(location.href).searchParams;
  let archiveUrl = params.get("url");
  // MIME-intercept fallback (DNR rule 10/11 — see service-worker.js).
  // When the extension catches an archive via Content-Type, the original
  // URL isn't carried through (queryTransform doesn't support regex
  // substitution). Recover from `document.referrer` as a best-effort;
  // this works for direct navigations but not for redirect chains.
  if (!archiveUrl && params.get("source") === "mime-intercept") {
    archiveUrl = document.referrer || null;
  }
  if (!archiveUrl) {
    const msg = document.createElement("p");
    msg.textContent = "No archive URL provided. Pass ?url=<archive-url>.";
    host.appendChild(msg);
    return;
  }

  const viewer = document.createElement("mdz-viewer");
  viewer.setAttribute("src", archiveUrl);
  viewer.setAttribute("theme", "auto");
  host.appendChild(viewer);

  // If the source was a blob: URL (user dropped a file in the popup),
  // revoke it once the archive is loaded — object URLs leak memory.
  if (archiveUrl.startsWith("blob:")) {
    viewer.addEventListener("mdz-loaded", () => URL.revokeObjectURL(archiveUrl), {
      once: true,
    });
  }
}

main();
