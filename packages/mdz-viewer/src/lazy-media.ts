/** Bind sanitized archive media to object URLs only while the preview owns them. */
export function observeMedia(
  host: HTMLElement,
  resolve: (path: string) => Promise<string | null>,
): () => void {
  let active = true;
  const urls = new Set<string>();
  const pending = new Map<string, Promise<string | null>>();
  async function load(node: Element, key: "src" | "poster" | "href") {
    const path = node.getAttribute("data-mdz-" + key);
    if (!path) return;
    node.removeAttribute("data-mdz-" + key);
    try {
      const promise = pending.get(path) ?? resolve(path);
      pending.set(path, promise);
      const url = await promise;
      if (!url) throw new Error("Missing asset");
      if (!active) {
        URL.revokeObjectURL(url);
        return;
      }
      urls.add(url);
      node.setAttribute(key, url);
    } catch {
      if (active) node.classList.add("mdz-asset-unverified");
      if (active) node.dispatchEvent(new CustomEvent("mdz-asset-unverified", {
        detail: { path }, bubbles: true, composed: true,
      }));
    }
  }
  function reveal(node: Element) {
    void load(node, "src");
    void load(node, "poster");
    void load(node, "href");
    // A track or source has no layout box of its own to observe.
    node.querySelectorAll("track[data-mdz-src],source[data-mdz-src],img[data-mdz-src]").forEach(child => void load(child, "src"));
  }
  const observer = typeof IntersectionObserver === "undefined" ? null :
    new IntersectionObserver((items) => {
      for (const item of items) {
        if (!active || !item.isIntersecting) continue;
        observer?.unobserve(item.target);
        reveal(item.target);
      }
    });
  host.querySelectorAll("[data-mdz-src],[data-mdz-poster],[data-mdz-href]").forEach((node) => {
    const target = node.closest("video,audio,picture") ?? node;
    if (observer) observer.observe(target);
    else reveal(target);
  });
  return () => {
    active = false;
    observer?.disconnect();
    for (const url of urls) URL.revokeObjectURL(url);
  };
}
