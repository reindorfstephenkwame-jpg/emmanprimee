const loginPanel = document.getElementById("loginPanel");
const dashboard = document.getElementById("dashboard");
const loginForm = document.getElementById("loginForm");
const loginError = document.getElementById("loginError");
const adminStatus = document.getElementById("adminStatus");
const state = { role: null, products: [], categories: [], demand: [], photos: [], users: [], cutoffs: [], audit: [] };

async function adminRequest(url, { method = "GET", body, formData } = {}) {
  const headers = {};
  const options = { method, credentials: "same-origin", cache: "no-store" };
  if (method !== "GET" && method !== "HEAD") headers["X-CSRF-Token"] = await getCsrfToken();
  if (formData) options.body = formData;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  options.headers = headers;
  const response = await fetchWithTimeout(url, options);
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return result;
}

function setStatus(message, isError = false) {
  adminStatus.textContent = message;
  adminStatus.dataset.error = String(isError);
  adminStatus.setAttribute("role", isError ? "alert" : "status");
}

function setCellContent(cell, value) {
  if (value instanceof Node) cell.append(value);
  else cell.textContent = String(value ?? "");
}

function renderTable(container, entries, columns, emptyMessage) {
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "admin-empty";
    empty.textContent = emptyMessage;
    container.replaceChildren(empty);
    return;
  }
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const header = document.createElement("tr");
  for (const column of columns) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = column.label;
    header.append(cell);
  }
  thead.append(header);
  table.append(thead);
  const tbody = document.createElement("tbody");
  for (const entry of entries) {
    const row = document.createElement("tr");
    for (const column of columns) {
      const cell = document.createElement("td");
      setCellContent(cell, column.render ? column.render(entry) : entry[column.key]);
      row.append(cell);
    }
    tbody.append(row);
  }
  table.append(tbody);
  container.replaceChildren(table);
}

function actionButton(label, action, data = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button";
  button.textContent = label;
  button.dataset.action = action;
  for (const [key, value] of Object.entries(data)) button.dataset[key] = String(value);
  return button;
}

function actionGroup(...buttons) {
  const group = document.createElement("div");
  group.className = "admin-actions";
  group.append(...buttons);
  return group;
}

function formattedDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function productCategoryName(product) {
  return state.categories.find((category) => category.id === product.category_id)?.name || "Unassigned";
}

function setSelectOptions(select, options, placeholder) {
  select.replaceChildren(new Option(placeholder, ""));
  for (const option of options) select.add(new Option(option.label, option.value));
}

function updateProductCategoryOptions() {
  const byId = new Map(state.categories.map((category) => [category.id, category]));
  const options = state.categories.map((category) => {
    const parent = category.parent_id ? byId.get(category.parent_id) : null;
    return { label: parent ? `${parent.name} / ${category.name}` : category.name, value: category.id };
  });
  const productCategory = document.querySelector("#productForm [name=category_id]");
  setSelectOptions(productCategory, options, "Choose a category");
  updateCategoryParentOptions();
}

function updateCategoryParentOptions(excludeId) {
  const categoryParent = document.querySelector("#categoryForm [name=parent_id]");
  const parents = state.categories.filter((category) => !category.parent_id && category.id !== excludeId)
    .map((category) => ({ label: category.name, value: category.id }));
  setSelectOptions(categoryParent, parents, "Top level");
}

function renderStats() {
  const published = state.products.filter((product) => product.published).length;
  const views = state.demand.reduce((total, item) => total + Number(item.count || 0), 0);
  const stats = [
    [published, `Published products / ${state.products.length} total`],
    [state.categories.length, "Catalogue categories"],
    [state.photos.length, "Private request photos"],
    [views, "Product interest signals · 30 days"]
  ];
  const container = document.getElementById("overviewStats");
  const nodes = stats.map(([value, label]) => {
    const card = document.createElement("div");
    card.className = "admin-stat";
    const number = document.createElement("strong");
    number.textContent = String(value);
    const caption = document.createElement("span");
    caption.textContent = label;
    card.append(number, caption);
    return card;
  });
  container.replaceChildren(...nodes);
}

function renderProducts() {
  renderTable(document.getElementById("productTable"), state.products, [
    { label: "SKU", key: "sku" },
    { label: "Product", key: "name" },
    { label: "Category", render: productCategoryName },
    { label: "Availability", render: (product) => product.availability === "in_stock" ? "In stock" : "Pre-order" },
    { label: "Catalogue", render: (product) => product.published ? "Published" : "Hidden" },
    {
      label: "Manage",
      render: (product) => {
        const editor = actionButton("Edit", "edit-product", { sku: product.sku });
        const form = document.createElement("form");
        form.className = "image-upload-form";
        const input = document.createElement("input");
        input.type = "file";
        input.name = "image";
        input.accept = "image/jpeg,image/png,image/webp";
        input.required = true;
        input.setAttribute("aria-label", `Choose product image for ${product.name}`);
        const upload = document.createElement("button");
        upload.type = "submit";
        upload.className = "button";
        upload.textContent = "Upload image";
        const status = document.createElement("span");
        status.setAttribute("role", "status");
        form.append(input, upload, status);
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          upload.disabled = true;
          status.textContent = "Uploading…";
          try {
            await adminRequest(`/api/admin/products/${encodeURIComponent(product.sku)}/images`, {
              method: "POST",
              formData: new FormData(form)
            });
            form.reset();
            status.textContent = "Image uploaded.";
          } catch (error) {
            status.textContent = error.message;
          } finally {
            upload.disabled = false;
          }
        });
        const controls = document.createElement("div");
        controls.className = "admin-user-controls";
        controls.append(editor, form);
        return controls;
      }
    }
  ], "No products yet. Add the first catalogue item above.");
}

function renderCategories() {
  const byId = new Map(state.categories.map((category) => [category.id, category]));
  renderTable(document.getElementById("categoryTable"), state.categories, [
    { label: "Category", key: "name" },
    { label: "Parent", render: (category) => byId.get(category.parent_id)?.name || "—" },
    { label: "URL name", key: "slug" },
    { label: "Sort", key: "sort" },
    { label: "Margin", render: (category) => category.margin_pct == null ? "Default" : `${category.margin_pct}%` },
    { label: "Manage", render: (category) => actionButton("Edit", "edit-category", { slug: category.slug }) }
  ], "No categories found.");
}

function renderDemand() {
  renderTable(document.getElementById("demandTable"), state.demand, [
    { label: "Product", key: "name" },
    { label: "SKU", key: "sku" },
    { label: "Signal", key: "event" },
    { label: "Count", key: "count" }
  ], "No product interest has been recorded yet.");
}

function renderAudit() {
  const columns = [
    { label: "Date", render: (entry) => formattedDate(entry.created_at) },
    { label: "Action", key: "action" },
    { label: "Record", render: (entry) => `${entry.entity || ""} ${entry.entity_id || ""}`.trim() },
    { label: "Details", render: (entry) => JSON.stringify(entry.detail || {}) }
  ];
  renderTable(document.getElementById("auditTable"), state.audit, columns, "No audit entries yet.");
  renderTable(document.getElementById("auditPreview"), state.audit.slice(0, 6), columns.slice(0, 3), "No recent changes.");
}

function renderPhotos() {
  renderTable(document.getElementById("photoTable"), state.photos, [
    {
      label: "Photo",
      render: (photo) => {
        const image = document.createElement("img");
        image.className = "photo-preview";
        image.src = `/api/admin/photos/${encodeURIComponent(photo.id)}`;
        image.alt = `Private request photo ${photo.id}`;
        image.loading = "lazy";
        return image;
      }
    },
    { label: "Reference", key: "id" },
    { label: "Received", render: (photo) => formattedDate(photo.created_at) },
    { label: "Expires", render: (photo) => photo.pinned ? "Pinned" : formattedDate(photo.expires_at) },
    {
      label: "Manage",
      render: (photo) => actionGroup(
        actionButton(photo.pinned ? "Unpin" : "Pin", "toggle-photo", { id: photo.id, pinned: photo.pinned }),
        actionButton("Delete", "delete-photo", { id: photo.id })
      )
    }
  ], "No request photos have been uploaded.");
}

function renderUsers() {
  renderTable(document.getElementById("userTable"), state.users, [
    { label: "Email", key: "email" },
    {
      label: "Access",
      render: (user) => {
        const form = document.createElement("form");
        form.className = "admin-user-controls";
        form.dataset.userId = user.id;
        const role = document.createElement("select");
        role.name = "role";
        role.setAttribute("aria-label", `Access level for ${user.email}`);
        role.add(new Option("Staff", "staff"));
        role.add(new Option("Owner", "owner"));
        role.value = user.role;
        const activeLabel = document.createElement("label");
        activeLabel.className = "admin-active";
        const active = document.createElement("input");
        active.type = "checkbox";
        active.name = "active";
        active.checked = user.active;
        activeLabel.append(active, document.createTextNode("Active"));
        const save = document.createElement("button");
        save.className = "button";
        save.type = "submit";
        save.textContent = "Save access";
        form.append(role, activeLabel, save);
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          save.disabled = true;
          try {
            await adminRequest(`/api/admin/users/${encodeURIComponent(user.id)}`, {
              method: "PATCH",
              body: { role: role.value, active: active.checked }
            });
            await refreshAfterWrite("Team access updated.");
          } catch (error) {
            setStatus(error.message, true);
          } finally {
            save.disabled = false;
          }
        });
        const reset = actionButton("Reset sign-in", "reset-totp", { id: user.id });
        const controls = document.createElement("div");
        controls.className = "admin-user-controls";
        controls.append(form, reset);
        return controls;
      }
    },
    { label: "Last sign in", render: (user) => formattedDate(user.last_login_at) }
  ], "No admin accounts found.");
}

function renderCutoffs() {
  renderTable(document.getElementById("cutoffTable"), state.cutoffs, [
    { label: "Method", render: (cutoff) => cutoff.mode === "sea" ? "Sea cargo" : "Air" },
    { label: "Closes on", key: "closes_on" },
    { label: "Arrival note", render: (cutoff) => cutoff.eta_text || "—" },
    { label: "Manage", render: (cutoff) => actionButton("Edit", "edit-cutoff", { id: cutoff.id }) }
  ], "No active shipment cutoffs.");
}

function fillSettings(settings) {
  const form = document.getElementById("settingsForm");
  for (const key of ["cny_ghs_rate", "air_per_kg_ghs", "sea_per_cbm_ghs", "round_to_ghs",
    "default_margin_pct", "default_margin_flat_pesewas", "whatsapp_number", "photo_retention_days"]) {
    form.elements[key].value = settings[key] ?? "";
  }
  document.getElementById("pricesUpdated").textContent = settings.prices_updated_at
    ? `Prices last updated ${settings.prices_updated_at}.` : "Prices have not been updated yet.";
}

async function loadDashboard(role = state.role) {
  state.role = role;
  const userRequest = role === "owner" ? adminRequest("/api/admin/users") : Promise.resolve({ users: [] });
  const [products, categories, settings, cutoffs, demand, photos, audit, users] = await Promise.all([
    adminRequest("/api/admin/products"),
    adminRequest("/api/admin/categories"),
    adminRequest("/api/admin/settings"),
    adminRequest("/api/admin/cutoffs"),
    adminRequest("/api/admin/demand"),
    adminRequest("/api/admin/photos"),
    adminRequest("/api/admin/audit?limit=100"),
    userRequest
  ]);
  state.products = products.products;
  state.categories = categories.categories;
  state.cutoffs = cutoffs.cutoffs;
  state.demand = demand.products;
  state.photos = photos.photos;
  state.audit = audit.entries;
  state.users = users.users;
  updateProductCategoryOptions();
  fillSettings(settings.settings);
  renderStats();
  renderProducts();
  renderCategories();
  renderDemand();
  renderAudit();
  renderPhotos();
  renderUsers();
  renderCutoffs();
}

async function refreshAfterWrite(message) {
  setStatus(message);
  try {
    await loadDashboard();
  } catch (error) {
    setStatus(`${message} Dashboard refresh failed: ${error.message}`, true);
  }
}

function openDashboard(role) {
  loginPanel.hidden = true;
  dashboard.hidden = false;
  document.getElementById("adminIdentity").textContent = `Signed in with ${role} access`;
  document.getElementById("teamNav").hidden = role !== "owner";
}

function showSection(sectionId) {
  if (sectionId === "teamPanel" && state.role !== "owner") return;
  setStatus("");
  for (const panel of dashboard.querySelectorAll(".admin-view")) panel.hidden = panel.id !== sectionId;
  for (const button of dashboard.querySelectorAll(".admin-nav button")) {
    if (button.dataset.section === sectionId) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
}

function resetProductForm() {
  const form = document.getElementById("productForm");
  form.reset();
  form.elements.sku.readOnly = false;
  form.elements.availability.value = "pre_order";
  form.elements.published.checked = false;
  document.getElementById("productFormHeading").textContent = "Add a product";
  document.getElementById("saveProduct").textContent = "Save product";
  document.getElementById("cancelProductEdit").hidden = true;
}

function productOptionsFromText(value) {
  if (!value.trim()) return [];
  return value.split(/\r?\n/).map((line) => {
    const separator = line.indexOf(":");
    if (separator <= 0) throw new Error("Write each option as Name: value, value.");
    const name = line.slice(0, separator).trim();
    const values = line.slice(separator + 1).split(",").map((item) => item.trim()).filter(Boolean);
    if (!name || !values.length) throw new Error("Each product option needs a name and at least one value.");
    return { name, values };
  });
}

function numberField(form, name) {
  const value = form.elements[name].value;
  return value === "" ? null : Number(value);
}

function editProduct(sku) {
  const product = state.products.find((item) => item.sku === sku);
  if (!product) return;
  const form = document.getElementById("productForm");
  for (const key of ["sku", "slug", "name", "category_id", "description", "cost_cny_fen", "weight_kg", "cbm",
    "moq", "availability",
    "margin_pct_override", "margin_flat_override_pesewas"]) {
    form.elements[key].value = product[key] ?? "";
  }
  form.elements.sku.readOnly = true;
  form.elements.published.checked = product.published;
  form.elements.options.value = (product.options || []).map((option) => `${option.name}: ${option.values.join(", ")}`).join("\n");
  document.getElementById("productFormHeading").textContent = `Edit ${product.sku}`;
  document.getElementById("saveProduct").textContent = "Save changes";
  document.getElementById("cancelProductEdit").hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function editCategory(slug) {
  const category = state.categories.find((item) => item.slug === slug);
  if (!category) return;
  const form = document.getElementById("categoryForm");
  updateCategoryParentOptions(category.id);
  form.elements.parent_id.disabled = state.categories.some((item) => item.parent_id === category.id);
  for (const key of ["name", "slug", "parent_id", "sort", "margin_pct", "margin_flat_pesewas"]) {
    form.elements[key].value = category[key] ?? "";
  }
  form.elements.slug.readOnly = true;
  document.getElementById("cancelCategoryEdit").hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function editCutoff(id) {
  const cutoff = state.cutoffs.find((item) => String(item.id) === id);
  if (!cutoff) return;
  const form = document.getElementById("cutoffForm");
  form.elements.id.value = cutoff.id;
  form.elements.mode.value = cutoff.mode;
  form.elements.mode.disabled = true;
  form.elements.closes_on.value = String(cutoff.closes_on).slice(0, 10);
  form.elements.eta_text.value = cutoff.eta_text || "";
  document.getElementById("cancelCutoffEdit").hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function wireForm(formId, submit) {
  const form = document.getElementById(formId);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    setStatus("");
    try {
      await submit(form);
    } catch (error) {
      setStatus(error.message, true);
    } finally {
      if (button) button.disabled = false;
    }
  });
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginError.textContent = "";
  const button = loginForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const turnstileToken = await getTurnstileToken("turnstile");
    const result = await adminRequest("/api/admin/login", {
      method: "POST",
      body: {
        email: loginForm.elements.email.value,
        password: loginForm.elements.password.value,
        code: loginForm.elements.code.value,
        ...(turnstileToken ? { turnstileToken } : {})
      }
    });
    setCsrfToken(result.csrfToken);
    openDashboard(result.role);
    showSection("overviewPanel");
    try {
      await loadDashboard(result.role);
      setStatus("Admin data is up to date.");
    } catch (error) {
      setStatus(error.message, true);
    }
  } catch (error) {
    loginError.textContent = error.message || "Sign-in failed.";
  } finally {
    button.disabled = false;
  }
});

document.querySelector(".admin-nav").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-section]");
  if (button) showSection(button.dataset.section);
});

document.getElementById("refreshDashboard").addEventListener("click", async (event) => {
  event.currentTarget.disabled = true;
  try {
    await loadDashboard();
    setStatus("Admin data is up to date.");
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    event.currentTarget.disabled = false;
  }
});

document.getElementById("logout").addEventListener("click", async () => {
  try {
    await adminRequest("/api/admin/logout", { method: "POST", body: {} });
    clearCsrfToken();
    dashboard.hidden = true;
    loginPanel.hidden = false;
    loginForm.reset();
    loginError.textContent = "";
  } catch (error) {
    setStatus(error.message, true);
  }
});

document.getElementById("newProduct").addEventListener("click", () => {
  resetProductForm();
  document.getElementById("productForm").scrollIntoView({ behavior: "smooth", block: "start" });
});
document.getElementById("cancelProductEdit").addEventListener("click", resetProductForm);
document.getElementById("productTable").addEventListener("click", (event) => {
  const button = event.target.closest('[data-action="edit-product"]');
  if (button) editProduct(button.dataset.sku);
});

wireForm("productForm", async (form) => {
  const payload = {
    sku: form.elements.sku.value.trim(),
    slug: form.elements.slug.value.trim(),
    name: form.elements.name.value.trim(),
    category_id: form.elements.category_id.value,
    description: form.elements.description.value.trim(),
    cost_cny_fen: numberField(form, "cost_cny_fen"),
    weight_kg: numberField(form, "weight_kg"),
    cbm: numberField(form, "cbm"),
    shipping_mode: "both",
    moq: numberField(form, "moq"),
    availability: form.elements.availability.value,
    lead_time_days_min: 7,
    lead_time_days_max: 14,
    margin_pct_override: numberField(form, "margin_pct_override"),
    margin_flat_override_pesewas: numberField(form, "margin_flat_override_pesewas"),
    published: form.elements.published.checked,
    options: productOptionsFromText(form.elements.options.value)
  };
  await adminRequest("/api/admin/products", { method: "POST", body: payload });
  resetProductForm();
  await refreshAfterWrite("Product saved.");
});

document.getElementById("categoryTable").addEventListener("click", (event) => {
  const button = event.target.closest('[data-action="edit-category"]');
  if (button) editCategory(button.dataset.slug);
});
document.getElementById("cancelCategoryEdit").addEventListener("click", () => {
  const form = document.getElementById("categoryForm");
  form.reset();
  form.elements.slug.readOnly = false;
  form.elements.parent_id.disabled = false;
  updateCategoryParentOptions();
  document.getElementById("cancelCategoryEdit").hidden = true;
});
wireForm("categoryForm", async (form) => {
  const payload = {
    name: form.elements.name.value.trim(),
    slug: form.elements.slug.value.trim(),
    parent_id: form.elements.parent_id.value || null,
    sort: numberField(form, "sort"),
    margin_pct: numberField(form, "margin_pct"),
    margin_flat_pesewas: numberField(form, "margin_flat_pesewas")
  };
  await adminRequest("/api/admin/categories", { method: "POST", body: payload });
  form.reset();
  form.elements.slug.readOnly = false;
  form.elements.parent_id.disabled = false;
  document.getElementById("cancelCategoryEdit").hidden = true;
  await refreshAfterWrite("Category saved.");
});

wireForm("settingsForm", async (form) => {
  const payload = {
    cny_ghs_rate: numberField(form, "cny_ghs_rate"),
    air_per_kg_ghs: numberField(form, "air_per_kg_ghs"),
    sea_per_cbm_ghs: numberField(form, "sea_per_cbm_ghs"),
    round_to_ghs: numberField(form, "round_to_ghs"),
    default_margin_pct: numberField(form, "default_margin_pct"),
    default_margin_flat_pesewas: numberField(form, "default_margin_flat_pesewas"),
    whatsapp_number: form.elements.whatsapp_number.value.trim(),
    photo_retention_days: numberField(form, "photo_retention_days")
  };
  await adminRequest("/api/admin/settings", { method: "PATCH", body: payload });
  await refreshAfterWrite("Settings saved.");
});

document.getElementById("cancelCutoffEdit").addEventListener("click", () => {
  const form = document.getElementById("cutoffForm");
  form.reset();
  form.elements.mode.disabled = false;
  document.getElementById("cancelCutoffEdit").hidden = true;
});
document.getElementById("cutoffTable").addEventListener("click", (event) => {
  const button = event.target.closest('[data-action="edit-cutoff"]');
  if (button) editCutoff(button.dataset.id);
});
wireForm("cutoffForm", async (form) => {
  const payload = {
    mode: form.elements.mode.value,
    closes_on: form.elements.closes_on.value,
    eta_text: form.elements.eta_text.value.trim()
  };
  if (form.elements.id.value) payload.id = form.elements.id.value;
  await adminRequest("/api/admin/cutoffs", { method: "POST", body: payload });
  form.reset();
  form.elements.mode.disabled = false;
  document.getElementById("cancelCutoffEdit").hidden = true;
  await refreshAfterWrite("Shipment cutoff saved.");
});

document.getElementById("photoTable").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  button.disabled = true;
  try {
    if (button.dataset.action === "toggle-photo") {
      await adminRequest(`/api/admin/photos/${encodeURIComponent(button.dataset.id)}/pin`, {
        method: "POST",
        body: { pinned: button.dataset.pinned !== "true" }
      });
      await refreshAfterWrite(button.dataset.pinned === "true" ? "Photo unpinned." : "Photo pinned.");
    } else if (button.dataset.action === "delete-photo" && window.confirm("Delete this private request photo?")) {
      await adminRequest(`/api/admin/photos/${encodeURIComponent(button.dataset.id)}`, { method: "DELETE" });
      await refreshAfterWrite("Request photo deleted.");
    }
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    button.disabled = false;
  }
});

wireForm("verifyForm", async (form) => {
  const result = await adminRequest("/api/admin/verify", { method: "POST", body: { message: form.elements.message.value } });
  const message = result.status === "valid" ? "Valid handoff message." :
    result.status === "altered" ? "Message check failed: the content may have changed." : "Message is expired or could not be verified.";
  const details = result.photoRef ? ` Photo ${result.photoRef} ${result.photoAvailable ? "is available" : "is no longer available"}.` : "";
  const output = document.getElementById("verifyResult");
  output.textContent = message + details;
  output.dataset.error = String(result.status !== "valid");
});

wireForm("inviteForm", async (form) => {
  const result = await adminRequest("/api/admin/users/invite", {
    method: "POST",
    body: { email: form.elements.email.value.trim(), role: form.elements.role.value }
  });
  const output = document.getElementById("inviteResult");
  output.replaceChildren(document.createTextNode(`Invitation expires in ${result.expiresInHours} hours. Share this setup link directly with the new admin: `));
  const link = document.createElement("a");
  link.href = result.setupUrl;
  link.textContent = result.setupUrl;
  link.rel = "noreferrer";
  output.append(link);
  form.reset();
  await refreshAfterWrite("Invitation created. Copy the setup link before leaving this page.");
});

document.getElementById("userTable").addEventListener("click", async (event) => {
  const button = event.target.closest('[data-action="reset-totp"]');
  if (!button || !window.confirm("Disable this admin's current sign-in and create a new setup link? They will need to choose a new password and enroll Google Authenticator. Share the link securely within 24 hours.")) return;
  button.disabled = true;
  try {
    const result = await adminRequest(`/api/admin/users/${encodeURIComponent(button.dataset.id)}/reset-totp`, {
      method: "POST",
      body: {}
    });
    const output = document.getElementById("inviteResult");
    output.replaceChildren(document.createTextNode(`Sign-in reset for ${result.email}. Share this setup link securely; it expires in ${result.expiresInHours} hours: `));
    const link = document.createElement("a");
    link.href = result.setupUrl;
    link.textContent = result.setupUrl;
    link.rel = "noreferrer";
    output.append(link);
    await refreshAfterWrite("Sign-in reset. Copy the setup link before leaving this page.");
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    button.disabled = false;
  }
});

document.getElementById("teamNav").addEventListener("click", () => showSection("teamPanel"));

async function restoreSession() {
  let role;
  try {
    ({ role } = await adminRequest("/api/admin/status"));
  } catch (error) {
    if (error.status !== 401) loginError.textContent = error.message;
    return;
  }
  openDashboard(role);
  showSection("overviewPanel");
  try {
    await loadDashboard(role);
    setStatus("Admin data is up to date.");
  } catch (error) {
    setStatus(error.message, true);
  }
}

resetProductForm();
restoreSession();
