const form = document.getElementById("customForm");
const errorMessage = document.getElementById("customError");
fetch("/api/site-config", { cache: "no-store" })
  .then((response) => response.json())
  .then((config) => {
    document.getElementById("photoConsent").textContent =
      `Your photo is stored for ${config.photoRetentionDays} days to match your request. Do not include people or personal documents.`;
  })
  .catch(() => {});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorMessage.textContent = "";
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  const data = new FormData(form);
  const request = {
    description: data.get("description").trim(),
    link: data.get("link").trim(),
    qty: Number(data.get("qty")),
    budgetGhs: data.get("budgetGhs") ? Number(data.get("budgetGhs")) : undefined,
    shippingMode: data.get("shippingMode") || undefined
  };
  try {
    const photo = data.get("photo");
    if (photo && photo.size) {
      const turnstileToken = await getTurnstileToken("turnstile");
      const token = await getCsrfToken();
      const payload = new FormData();
      payload.append("photo", photo);
      if (turnstileToken) payload.append("turnstileToken", turnstileToken);
      const response = await fetch("/api/photo", {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-CSRF-Token": token },
        body: payload,
        signal: AbortSignal.timeout(20000)
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || "Could not upload photo");
      }
      request.photoRef = (await response.json()).photoRef;
    }
    sessionStorage.setItem("ep-custom-request", JSON.stringify(request));
    window.location.href = "/review.html";
  } catch (error) {
    errorMessage.textContent = error.message || "Could not prepare request. Try again.";
    submit.disabled = false;
  }
});
