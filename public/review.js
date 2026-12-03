const list = document.getElementById("reviewList");
const preview = document.getElementById("handoffPreview");
const sendButton = document.getElementById("sendWhatsApp");
const reviewTotal = document.getElementById("reviewTotal");
let preparedWaUrl = null;
let items = getRequestList();
let custom = null;
let productsBySku = new Map();
try { custom = JSON.parse(sessionStorage.getItem("ep-custom-request") || "null"); } catch {}

function formatGhs(pesewas) {
  return new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(pesewas / 100);
}

function createShippingChoice(option, itemIndex, selectedMode, disabled) {
  const label = document.createElement("label");
  label.className = "shipping-lane";
  const input = document.createElement("input");
  input.type = "radio";
  input.name = `shipping-${itemIndex}`;
  input.value = option.mode;
  input.checked = option.mode === selectedMode;
  input.disabled = disabled;
  input.dataset.sku = items[itemIndex].sku;
  const detail = document.createElement("span");
  detail.className = "shipping-lane-copy";
  const title = document.createElement("strong");
  title.textContent = option.label;
  const time = document.createElement("small");
  time.textContent = `Transit: ${option.leadTimeDaysMin}–${option.leadTimeDaysMax} days`;
  detail.append(title, time);
  label.append(input, detail);
  return label;
}

function updateReviewTotal() {
  const ready = items.length > 0 && items.every((item) => {
    const product = productsBySku.get(item.sku);
    return product && product.shippingOptions.some((option) => option.mode === item.shippingMode);
  });
  if (!ready) {
    reviewTotal.textContent = "Choose a shipping method for each product to see the goods subtotal.";
    sendButton.disabled = true;
    return;
  }
  const total = items.reduce((sum, item) =>
    sum + productsBySku.get(item.sku).pricePesewas * item.qty, 0);
  reviewTotal.textContent = `Goods subtotal: ${formatGhs(total)}. Shipping is charged separately based on the goods' weight.`;
  sendButton.disabled = false;
}

function renderCatalogItems() {
  if (!items.length) {
    const empty = document.createElement("p");
    empty.textContent = "No items have been added.";
    list.replaceChildren(empty);
    updateReviewTotal();
    return;
  }
  const sections = items.map((item, index) => {
    const product = productsBySku.get(item.sku);
    const section = document.createElement("section");
    section.className = "review-product";
    const heading = document.createElement("h3");
    heading.textContent = product ? `${product.name} · ${item.sku} × ${item.qty}` : `${item.sku} is unavailable`;
    section.append(heading);
    if (!product) {
      const unavailable = document.createElement("p");
      unavailable.textContent = "Remove this item from your saved request and add an available product.";
      section.append(unavailable);
      return section;
    }
    const fieldset = document.createElement("fieldset");
    fieldset.className = "shipping-lanes";
    const legend = document.createElement("legend");
    legend.textContent = "Choose shipping method";
    fieldset.append(legend);
    for (const option of product.shippingOptions) {
      fieldset.append(createShippingChoice(option, index, item.shippingMode, product.shippingOptions.length === 1));
    }
    section.append(fieldset);
    return section;
  });
  list.replaceChildren(...sections);
  updateReviewTotal();
}

if (custom) {
  const heading = document.createElement("strong");
  heading.textContent = "Custom request";
  const description = document.createElement("p");
  description.textContent = custom.description;
  const quantity = document.createElement("p");
  quantity.textContent = `Quantity: ${custom.qty}${custom.budgetGhs ? ` / Budget: GH₵${custom.budgetGhs}` : ""}`;
  const shipping = document.createElement("p");
  shipping.textContent = `Shipping preference: ${custom.shippingMode === "air" ? "Air" : custom.shippingMode === "sea" ? "Sea cargo" : "To be confirmed"}`;
  list.replaceChildren(heading, description, quantity, shipping);
  reviewTotal.textContent = "Shipping is charged separately based on the goods' weight. The team will confirm the final amount.";
} else {
  sendButton.disabled = true;
  fetchWithTimeout("/api/catalog", { headers: { "Accept": "application/json" } })
    .then(async (response) => {
      if (!response.ok) throw new Error("Could not load product and shipping details.");
      const catalog = await response.json();
      productsBySku = new Map(catalog.products.map((product) => [product.sku, product]));
      for (const item of items) {
        const product = productsBySku.get(item.sku);
        if (product && product.shippingOptions.length === 1) item.shippingMode = product.shippingOptions[0].mode;
        else if (product && !product.shippingOptions.some((option) => option.mode === item.shippingMode)) delete item.shippingMode;
      }
      saveRequestList(items);
      renderCatalogItems();
    })
    .catch((error) => {
      list.textContent = error.message || "Could not load product and shipping details.";
      reviewTotal.textContent = "Shipping choices are unavailable.";
    });
}

list.addEventListener("change", (event) => {
  const input = event.target.closest('input[type="radio"][data-sku]');
  if (!input) return;
  const item = items.find((entry) => entry.sku === input.dataset.sku);
  if (!item) return;
  item.shippingMode = input.value;
  saveRequestList(items);
  preparedWaUrl = null;
  preview.hidden = true;
  sendButton.textContent = "Prepare WhatsApp message";
  updateReviewTotal();
});

sendButton.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const error = document.getElementById("handoffError");
  error.textContent = "";
  button.disabled = true;
  button.textContent = preparedWaUrl ? "Opening WhatsApp…" : "Preparing message…";
  try {
    if (preparedWaUrl) {
      window.location.assign(preparedWaUrl);
      return;
    }
    const turnstileToken = await getTurnstileToken("turnstile");
    const payload = custom
      ? { custom: { ...custom, photoRef: undefined }, photoRef: custom.photoRef }
      : { items };
    if (turnstileToken) payload.turnstileToken = turnstileToken;
    const response = await postJson("/api/handoff", payload);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not prepare request");
    preparedWaUrl = data.waUrl;
    preview.textContent = data.message;
    preview.hidden = false;
    sendButton.textContent = "Open WhatsApp";
  } catch (error) {
    button.disabled = false;
    button.textContent = preparedWaUrl ? "Open WhatsApp" : "Prepare WhatsApp message";
    document.getElementById("handoffError").textContent = error.message || "Could not prepare request. Try again.";
  } finally {
    if (preparedWaUrl) button.disabled = false;
  }
});
