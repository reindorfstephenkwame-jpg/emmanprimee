function formatGhs(pesewas) {
  return new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(pesewas / 100);
}

async function load() {
  const slug = new URLSearchParams(location.search).get("slug");
  const page = document.getElementById("productPage");
  if (!slug) { page.innerHTML = "<h1>Product not found</h1>"; return; }
  const response = await fetch(`/api/product/${encodeURIComponent(slug)}`);
  if (!response.ok) { page.innerHTML = "<h1>Product not found</h1>"; return; }
  const { product } = await response.json();
  const image = product.image
    ? `<img class="product-detail-image" src="${escapeHtml(product.image.url)}" width="${product.image.width}" height="${product.image.height}" alt="${escapeHtml(product.name)}">`
    : "";
  const shippingChoices = product.shippingOptions.map((option) => `
    <label class="shipping-lane">
      <input type="radio" name="shippingMode" value="${option.mode}">
      <span class="shipping-lane-copy"><strong>${escapeHtml(option.label)}</strong><small>Transit: ${option.leadTimeDaysMin}–${option.leadTimeDaysMax} days</small></span>
    </label>
  `).join("");
  page.innerHTML = `
    <a href="/">&larr; Back to catalogue</a>
    <div class="hero product-hero">
      <div>${image}<p class="hero-index">${escapeHtml(product.sku)}</p><h1>${escapeHtml(product.name)}</h1><p class="hero-copy">${escapeHtml(product.description)}</p></div>
      <aside class="custom-panel">
        <p class="panel-label">${escapeHtml(product.availability.replace("_", " ").toUpperCase())}</p>
        <p>MOQ ${product.moq}. Shipping is charged separately based on the goods' weight.</p>
        <div class="price-row"><span>Goods price</span><strong>${formatGhs(product.pricePesewas)}</strong></div>
        <fieldset class="shipping-lanes"><legend>Choose shipping method</legend>${shippingChoices}</fieldset>
        <p id="shippingError" class="shipping-error" role="alert" hidden></p>
        <button id="add" class="button button-accent">Add to request</button>
      </aside>
    </div>`;
  document.getElementById("add").addEventListener("click", () => {
    const selectedMode = page.querySelector('input[name="shippingMode"]:checked')?.value;
    if (!selectedMode) {
      const error = document.getElementById("shippingError");
      error.textContent = "Choose air or sea cargo to continue.";
      error.hidden = false;
      page.querySelector('input[name="shippingMode"]')?.focus();
      return;
    }
    const items = getRequestList();
    const existing = items.find((item) => item.sku === product.sku);
    if (existing) {
      existing.qty += 1;
      existing.shippingMode = selectedMode;
    } else {
      items.push({ sku: product.sku, qty: 1, shippingMode: selectedMode });
    }
    saveRequestList(items);
    location.href = "/review.html";
  });
}

load().catch((error) => {
  document.getElementById("productPage").innerHTML =
    `<h1>Product details unavailable</h1><p>${escapeHtml(error.message || "Try again later.")}</p>`;
});
