const $ = (id) => document.getElementById(id);

document.addEventListener("DOMContentLoaded", () => {
  $("reservationForm").addEventListener("submit", createReservation);
  document.querySelectorAll(".nav-link").forEach((link) => {
    link.addEventListener("click", () => setActiveSection(link.dataset.section));
  });
  window.addEventListener("hashchange", syncNavigation);
  syncNavigation();
  refreshAll();
  loadProducts();
});

function setActiveSection(section) {
  document.querySelectorAll(".nav-link").forEach((link) => {
    link.classList.toggle("active", link.dataset.section === section);
  });
  const labels = { overview: "Overview", inventory: "Inventory", reservations: "Reservations" };
  $("pageCrumb").textContent = labels[section] || "Overview";
}

function syncNavigation() {
  const section = (window.location.hash || "#overview").slice(1);
  setActiveSection(["overview", "inventory", "reservations"].includes(section) ? section : "overview");
}

async function refreshAll() {
  await Promise.all([checkHealth(), loadDashboardStats(), loadInventory(), loadReservations()]);
}

async function checkHealth() {
  const status = $("connectionStatus");
  const result = $("healthResult");
  const pill = $("systemPill");
  status.textContent = "Checking system";
  result.textContent = "Checking API and database connectivity…";
  try {
    const response = await fetch("/api/health");
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Health check failed");
    status.textContent = "System operational";
    result.textContent = `API online · Database ${String(data.database || "connected").toLowerCase()} · Last checked ${new Date(data.timestamp).toLocaleTimeString()}`;
    pill.classList.remove("offline");
    $("statusDot").style.background = "#20a875";
  } catch (error) {
    status.textContent = "System unavailable";
    result.textContent = error.message;
    pill.classList.add("offline");
    $("statusDot").style.background = "#d25b5b";
  }
}

async function loadDashboardStats() {
  const ids = ["productsCount", "availableStock", "reservationCount", "ordersCount"];
  try {
    const response = await fetch("/api/dashboard/stats");
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.message || "Unable to load statistics");
    const stats = data.stats;
    $(ids[0]).textContent = Number(stats.total_products).toLocaleString();
    $(ids[1]).textContent = Number(stats.available_stock).toLocaleString();
    $(ids[2]).textContent = Number(stats.active_reservations).toLocaleString();
    $(ids[3]).textContent = Number(stats.confirmed_reservations).toLocaleString();
  } catch (error) {
    console.error("Dashboard statistics:", error);
    ids.forEach((id) => { $(id).textContent = "—"; });
  }
}

async function loadInventory() {
  const body = $("inventoryTableBody");
  body.replaceChildren(makeStateRow(8, "Loading inventory…"));
  $("inventoryMessage").textContent = "Retrieving current stock position";
  try {
    const response = await fetch("/api/inventory");
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.message || "Unable to load inventory");
    body.replaceChildren();
    data.inventory.forEach((item) => {
      const row = document.createElement("tr");
      const values = [
        item.product_name, item.sku, item.node_name,
        item.total_stock, item.reserved_stock, item.sold_stock,
        item.safety_stock, item.available_stock
      ];
      values.forEach((value, index) => {
        const cell = document.createElement("td");
        cell.textContent = value ?? "—";
        if (index >= 3) cell.classList.add("numeric");
        row.appendChild(cell);
      });
      body.appendChild(row);
    });
    if (!data.inventory.length) body.appendChild(makeStateRow(8, "No inventory records found."));
    $("inventoryMessage").textContent = `${data.count} inventory records`;
    $("inventoryCount").textContent = `${data.count} records`;
  } catch (error) {
    body.replaceChildren(makeStateRow(8, error.message));
    $("inventoryMessage").textContent = "Inventory could not be loaded";
  }
}

function makeStateRow(colspan, message) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.colSpan = colspan;
  cell.className = "table-state";
  cell.textContent = message;
  row.appendChild(cell);
  return row;
}

async function loadProducts() {
  const select = $("reservationProduct");
  try {
    const response = await fetch("/api/products");
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.message || "Unable to load products");
    select.replaceChildren();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose a product";
    select.appendChild(placeholder);
    data.products.forEach((product) => {
      const option = document.createElement("option");
      option.value = product.sku;
      option.textContent = `${product.name} · ${product.sku}`;
      select.appendChild(option);
    });
  } catch (error) {
    select.replaceChildren();
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Products unavailable";
    select.appendChild(option);
    showFormMessage(error.message, "error");
  }
}

async function createReservation(event) {
  event.preventDefault();
  const sku = $("reservationProduct").value;
  const quantity = Number($("reservationQuantity").value);
  const button = $("reserveButton");
  if (!sku || !Number.isSafeInteger(quantity) || quantity <= 0) {
    showFormMessage("Choose a product and enter a valid whole-number quantity.", "error");
    return;
  }

  button.disabled = true;
  button.textContent = "Creating reservation…";
  showFormMessage("Checking availability and placing a temporary hold…");
  try {
    const response = await fetch("/api/reservations", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ items: [{ sku, quantity }] })
    });
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.message || "Reservation could not be created");
    showFormMessage(`Reservation created · ${data.reservation.id}`, "success");
    $("reservationForm").reset();
    $("reservationQuantity").value = "1";
    await Promise.all([loadReservations(), loadInventory(), loadDashboardStats()]);
  } catch (error) {
    showFormMessage(error.message, "error");
  } finally {
    button.disabled = false;
    button.innerHTML = 'Reserve inventory <span>→</span>';
  }
}

function showFormMessage(message, type = "") {
  const element = $("reservationMessage");
  element.textContent = message;
  element.className = `form-message${type ? ` ${type}` : ""}`;
}

async function loadReservations() {
  const body = $("reservationTableBody");
  body.replaceChildren(makeStateRow(7, "Loading reservations…"));
  $("reservationHistoryMessage").textContent = "Loading…";
  try {
    const response = await fetch("/api/reservations");
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.message || "Unable to load reservations");
    body.replaceChildren();
    data.reservations.forEach((reservation) => {
      const row = document.createElement("tr");
      const items = Array.isArray(reservation.items) ? reservation.items : [];
      const productNames = items.map((item) => item.productName || item.sku).join(", ");
      const quantity = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
      const locations = [...new Set(items.map((item) => item.nodeName).filter(Boolean))].join(", ") || "—";
      const values = [reservation.id.substring(0, 8).toUpperCase(), productNames || "—", quantity, locations];
      values.forEach((value, index) => {
        const cell = document.createElement("td");
        cell.textContent = value;
        if (index === 2) cell.classList.add("numeric");
        row.appendChild(cell);
      });

      const statusCell = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `status-badge status-${reservation.status}`;
      badge.textContent = reservation.status;
      statusCell.appendChild(badge);
      row.appendChild(statusCell);

      const expiryCell = document.createElement("td");
      expiryCell.textContent = reservation.expires_at ? new Date(reservation.expires_at).toLocaleString() : "—";
      row.appendChild(expiryCell);

      const actionCell = document.createElement("td");
      if (reservation.status === "HELD") {
        const confirm = document.createElement("button");
        confirm.type = "button";
        confirm.textContent = "Confirm";
        confirm.className = "action-button confirm-button";
        confirm.addEventListener("click", () => updateReservation(reservation.id, "confirm", confirm));
        const release = document.createElement("button");
        release.type = "button";
        release.textContent = "Release";
        release.className = "action-button release-button";
        release.addEventListener("click", () => updateReservation(reservation.id, "release", release));
        actionCell.append(confirm, release);
      } else {
        actionCell.textContent = "—";
      }
      row.appendChild(actionCell);
      body.appendChild(row);
    });
    if (!data.reservations.length) body.appendChild(makeStateRow(7, "No reservations yet. Create one to see activity here."));
    $("reservationHistoryMessage").textContent = `${data.count} total`;
  } catch (error) {
    body.replaceChildren(makeStateRow(7, error.message));
    $("reservationHistoryMessage").textContent = "Unable to load";
  }
}

async function updateReservation(id, action, button) {
  if (button) button.disabled = true;
  $("reservationHistoryMessage").textContent = `${action === "confirm" ? "Confirming" : "Releasing"}…`;
  try {
    const response = await fetch(`/api/reservations/${id}/${action}`, { method: "POST" });
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.message || `Unable to ${action} reservation`);
    await Promise.all([loadReservations(), loadInventory(), loadDashboardStats()]);
    showFormMessage(`Reservation ${action}ed successfully.`, "success");
  } catch (error) {
    $("reservationHistoryMessage").textContent = error.message;
    await loadReservations();
  }
}
