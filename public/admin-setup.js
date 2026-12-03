const panel = document.getElementById("setupPanel");
const token = new URLSearchParams(location.search).get("token") || "";
history.replaceState(null, "", "/admin-setup.html");

async function loadSetup() {
  const response = await fetch(`/api/admin/setup-info?token=${encodeURIComponent(token)}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Invitation is invalid or expired.");
  const setup = await response.json();
  panel.innerHTML = `
    <p>Activate access for <strong>${escapeHtml(setup.email)}</strong>. Scan this QR code with Google Authenticator or another TOTP app, then choose a password and enter the current six-digit code.</p>
    <img class="setup-qr" src="${setup.qrDataUrl}" width="220" height="220" alt="Authenticator QR code">
    <form id="setupForm" class="custom-form">
      <label>Password (at least 12 characters)<input type="password" name="password" minlength="12" maxlength="1024" autocomplete="new-password" required></label>
      <label>Google Authenticator code<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required></label>
      <p id="setupError" role="alert"></p>
      <button class="button button-accent" type="submit">Activate account</button>
    </form>`;
  panel.querySelector("#setupForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button");
    const error = form.querySelector("#setupError");
    button.disabled = true;
    error.textContent = "";
    try {
      const response = await postJson("/api/admin/setup", {
        token,
        password: form.elements.password.value,
        code: form.elements.code.value
      });
      if (!response.ok) throw new Error((await response.json()).error || "Could not finish setup.");
      panel.textContent = "Account activated. Sign in with your password and Google Authenticator code.";
      const link = document.createElement("a");
      link.href = "/admin.html";
      link.textContent = "Go to admin sign in";
      panel.append(link);
    } catch (problem) {
      error.textContent = problem.message;
      button.disabled = false;
    }
  });
}

loadSetup().catch((error) => { panel.textContent = error.message; });
