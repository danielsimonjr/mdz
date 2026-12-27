/** Bind sanitized archive media to object URLs only while the preview owns them. */
export function observeMedia(
  host: HTMLElement,
  resolve: (path: string) => Promise<string | null>,
): () => void {
  let active = true;
  const urls = new Set<string>();
  const pending = new Map<string, Promise<string | null>>();
  async function load(node: Element, key: "src" | "poster") {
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
  }
  const observer = typeof IntersectionObserver === "undefined" ? null :
    new IntersectionObserver((items) => {
      for (const item of items) {
        if (!active || !item.isIntersecting) continue;
        observer?.unobserve(item.target);
        reveal(item.target);
      }
    });
  host.querySelectorAll("[data-mdz-src],[data-mdz-poster]").forEach((node) => {
    if (observer) observer.observe(node);
    else reveal(node);
  });
  return () => {
    active = false;
    observer?.disconnect();
    for (const url of urls) URL.revokeObjectURL(url);
  };
}
