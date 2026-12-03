const grid = document.getElementById("productGrid");
const count = document.getElementById("productCount");
const nav = document.getElementById("categoryNav");
const empty = document.getElementById("emptySearch");
const title = document.getElementById("catalogTitle");
const searchForm = document.getElementById("searchForm");
const searchInput = document.getElementById("searchInput");

function updateRequestCounter(items) {
  document.getElementById("mobileRequestCount").textContent = `${items.length} item${items.length === 1 ? "" : "s"}`;
}

function formatGhs(pesewas) {
  return new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(pesewas / 100);
}

function productSvg() {
  return '<svg viewBox="0 0 120 120" aria-hidden="true"><rect x="20" y="28" width="80" height="64" fill="var(--brand-paper)" stroke="var(--brand-ink)" stroke-width="4"/><path d="M20 28l40-18 40 18M60 10v82M20 92h80" fill="none" stroke="var(--brand-ink)" stroke-width="4"/><rect x="44" y="58" width="32" height="34" fill="var(--brand-accent)" stroke="var(--brand-ink)" stroke-width="4"/></svg>';
}

function formatShippingRange(option) {
  return `${option.leadTimeDaysMin}–${option.leadTimeDaysMax} days`;
}

function renderProducts(products) {
  grid.innerHTML = products.map((product) => `
    <article class="product-card">
      <a class="product-image" href="/product.html?slug=${encodeURIComponent(product.slug)}" aria-label="${escapeHtml(product.name)}">
        ${product.image
          ? `<img src="${escapeHtml(product.image.url)}" width="${product.image.width}" height="${product.image.height}" loading="lazy" alt="${escapeHtml(product.name)}">`
          : productSvg()}
        <span class="stamp">AIR + SEA CARGO</span>
        <span class="availability">${product.availability === "in_stock" ? "IN STOCK" : "PRE-ORDER"}</span>
      </a>
      <div class="product-info">
        <span class="product-sku">${escapeHtml(product.sku)} / MOQ ${product.moq}</span>
        <h3><a href="/product.html?slug=${encodeURIComponent(product.slug)}">${escapeHtml(product.name)}</a></h3>
        <div class="price-row"><span>Goods price</span><strong>${formatGhs(product.pricePesewas)}</strong></div>
        <div class="shipping-estimates" aria-label="Shipping options">
          ${product.shippingOptions.map((option) => `
            <div class="shipping-estimate">
              <span><strong>${escapeHtml(option.label)}</strong><small>${formatShippingRange(option)}</small></span>
            </div>
          `).join("")}
        </div>
        <p class="shipping-note">Shipping is charged separately based on the goods' weight.</p>
        <button class="add-button" type="button" data-sku="${escapeHtml(product.sku)}" data-product-id="${escapeHtml(product.id)}">Add to request</button>
      </div>
    </article>
  `).join("");
  count.textContent = `${products.length} item${products.length === 1 ? "" : "s"}`;
  empty.hidden = products.length !== 0;
  grid.hidden = products.length === 0;
  grid.queryState = "ready";
}

async function loadCatalog(params = "") {
  try {
    const response = await fetchWithTimeout(`/api/catalog${params}`, { headers: { "Accept": "application/json" } });
    if (!response.ok) throw new Error("Could not load catalogue");
    const data = await response.json();
    const updated = document.getElementById("pricesUpdated");
    updated.textContent = data.pricesUpdatedAt ? `Prices updated ${data.pricesUpdatedAt}` : "Price update date not set";
    const cutoffs = new Map((data.shipmentCutoffs || []).map((cutoff) => [cutoff.mode, cutoff]));
    for (const mode of ["air", "sea"]) {
      const element = document.getElementById(`${mode}Cutoff`);
      const cutoff = cutoffs.get(mode);
      element.textContent = cutoff
        ? `Next ${mode} cargo closes ${new Intl.DateTimeFormat("en-GH", { day: "numeric", month: "short" }).format(new Date(`${cutoff.closes_on}T00:00:00`))}`
        : `${mode === "air" ? "Air" : "Sea"} cargo close date to be confirmed`;
    }
    if (!nav.dataset.ready) {
      nav.innerHTML = data.categories.filter((item) => !item.parent_id).map((item) => {
        const children = data.categories.filter((child) => child.parent_id === item.id);
        return `<div class="category-group"><a href="#" data-category="${escapeHtml(item.slug)}">${escapeHtml(item.name)}</a>${children.map((child) =>
          `<a class="subcategory-link" href="#" data-category="${escapeHtml(child.slug)}">${escapeHtml(child.name)}</a>`
        ).join("")}</div>`;
      }
      ).join("");
      nav.dataset.ready = "true";
    }
    renderProducts(data.products);
  } catch (error) {
    count.textContent = "Catalogue unavailable";
    grid.innerHTML = `<div class="empty-search"><h3>Could not load products</h3><p>Check your connection and try again.</p></div>`;
  }
}

nav.addEventListener("click", (event) => {
  const link = event.target.closest("[data-category]");
  if (!link) return;
  event.preventDefault();
  title.textContent = link.textContent;
  loadCatalog(`?category=${encodeURIComponent(link.dataset.category)}`);
});

searchForm.addEventListener("submit", (event) => {
  event.preventEvent = true;
  event.preventDefault();
  const query = searchInput.value.trim();
  title.textContent = query ? `Search: ${query}` : "New arrivals";
  loadCatalog(query ? `?search=${encodeURIComponent(query)}` : "");
});

grid.addEventListener("click", (event) => {
  const button = event.target.closest("[data-sku]");
  if (!button) return;
  const items = getRequestList();
  const existing = items.find((item) => item.sku === button.dataset.sku);
  if (existing) existing.qty += 1;
  else items.push({ sku: button.dataset.sku, qty: 1 });
  saveRequestList(items);
  updateRequestCounter(items);
  button.textContent = "Added";
  postJson("/api/event", { productId: button.dataset.productId, event: "add" }).catch(() => {});
  setTimeout(() => { button.textContent = "Add to request"; }, 900);
});

updateRequestCounter(getRequestList());
loadCatalog();
