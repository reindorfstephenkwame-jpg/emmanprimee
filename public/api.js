let csrfToken;

async function getCsrfToken() {
  if (csrfToken) return csrfToken;
  const response = await fetchWithTimeout("/api/csrf", { credentials: "same-origin" });
  if (!response.ok) throw new Error("Could not start a secure request");
  csrfToken = (await response.json()).csrfToken;
  return csrfToken;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function postJson(url, payload, options = {}) {
  const token = await getCsrfToken();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeout || 15000);
  try {
    return await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeout);
  }
}

function setCsrfToken(token) {
  csrfToken = token;
}

function clearCsrfToken() {
  csrfToken = undefined;
}

function getRequestList() {
  for (const key of ["localStorage", "sessionStorage"]) {
    try {
      const storage = window[key];
      const items = JSON.parse(storage.getItem("ep-request") || "[]");
      if (Array.isArray(items)) {
        return items.filter((item) => item && /^[A-Z0-9-]{1,32}$/.test(item.sku) &&
          Number.isInteger(item.qty) && item.qty >= 1 && item.qty <= 999);
      }
    } catch {}
  }
  return [];
}

function saveRequestList(items) {
  for (const key of ["localStorage", "sessionStorage"]) {
    try {
      const storage = window[key];
      storage.setItem("ep-request", JSON.stringify(items));
      return true;
    } catch {}
  }
  return false;
}

let turnstileLoadPromise;

function loadTurnstile() {
  if (typeof window.turnstile?.render === "function") return Promise.resolve(window.turnstile);
  if (!turnstileLoadPromise) {
    turnstileLoadPromise = new Promise((resolve, reject) => {
      window.turnstileReady = () => {
        if (typeof window.turnstile?.render !== "function") {
          reject(new Error("Security check could not load"));
          return;
        }
        resolve(window.turnstile);
      };
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=turnstileReady&render=explicit";
      script.async = true;
      script.defer = true;
      script.onerror = () => reject(new Error("Security check could not load"));
      document.head.appendChild(script);
    }).catch((error) => {
      turnstileLoadPromise = undefined;
      throw error;
    });
  }
  return turnstileLoadPromise;
}

async function getTurnstileToken(containerId) {
  const configResponse = await fetchWithTimeout("/api/site-config", { cache: "no-store" });
  if (!configResponse.ok) throw new Error("Security check settings unavailable");
  const { turnstileSiteKey } = await configResponse.json();
  if (!turnstileSiteKey) return undefined;
  const turnstile = await loadTurnstile();
  return new Promise((resolve, reject) => {
    const widgetId = turnstile.render(`#${containerId}`, {
      sitekey: turnstileSiteKey,
      callback: resolve,
      "error-callback": () => reject(new Error("Security check failed")),
      "expired-callback": () => reject(new Error("Security check expired"))
    });
    setTimeout(() => {
      if (!turnstile.getResponse(widgetId)) reject(new Error("Complete the security check"));
    }, 120000);
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

async function applyBranding() {
  const response = await fetchWithTimeout("/api/site-config", { cache: "no-store" });
  if (!response.ok) throw new Error("Brand settings unavailable");
  const { brand, whatsappNumber } = await response.json();
  document.title = document.title.replace(/Import desk/g, () => brand.name);
  document.querySelectorAll("[data-brand-name]").forEach((element) => {
    element.textContent = brand.name;
  });
  document.querySelectorAll(".brand[href='/']").forEach((element) => {
    element.setAttribute("aria-label", `${brand.name} home`);
  });
  document.querySelectorAll("[data-brand-logo]").forEach((image) => {
    if (typeof brand.logoPath === "string" && brand.logoPath.startsWith("/") && !brand.logoPath.startsWith("//")) {
      image.src = brand.logoPath;
    }
  });
  document.querySelectorAll("[data-whatsapp]").forEach((link) => {
    if (/^\d{8,15}$/.test(whatsappNumber)) link.href = `https://wa.me/${whatsappNumber}`;
  });
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && /^#[0-9a-f]{6}$/i.test(brand.accent)) meta.content = brand.accent;
}

applyBranding().catch((error) => console.error("Could not load brand settings:", error));
