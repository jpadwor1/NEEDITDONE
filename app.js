const adminState = {
  jobs: []
};

function parseMoney(value) {
  const normalized = String(value || "").replace(/[^0-9.]/g, "");
  const amount = Number.parseFloat(normalized);
  return Number.isFinite(amount) ? amount : 0;
}

function formatMoney(value) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0
  }).format(value || 0);
}

function statusClass(status) {
  return `status-pill status-${status}`;
}

function statusLabel(status) {
  switch (status) {
    case "contacted":
      return "Contacted";
    case "booked":
      return "Booked";
    case "done":
      return "Done";
    default:
      return "New";
  }
}

async function apiFetch(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options
  });

  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const message = typeof payload === "string" ? payload : payload.error;
    throw new Error(message || "Request failed.");
  }

  return payload;
}

function initRequestForm() {
  const form = document.querySelector("#job-request-form");
  const feedback = document.querySelector("#request-feedback");
  if (!form) {
    return;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submitButton = form.querySelector("button[type='submit']");
    const formData = new FormData(form);
    submitButton.disabled = true;
    if (feedback) {
      feedback.textContent = "Sending your request...";
      feedback.className = "helper-text";
    }

    try {
      await apiFetch("/api/jobs", {
        method: "POST",
        body: formData
      });
      window.location.href = "thank-you.html";
    } catch (error) {
      if (feedback) {
        feedback.textContent = error.message;
        feedback.className = "helper-text error-text";
      }
    } finally {
      submitButton.disabled = false;
    }
  });
}

function renderStats(stats) {
  document.querySelector("#stat-new").textContent = String(stats.newCount || 0);
  document.querySelector("#stat-booked").textContent = String(stats.bookedCount || 0);
  document.querySelector("#stat-quoted").textContent = formatMoney(stats.quotedTotal || 0);
  document.querySelector("#stat-paid").textContent = formatMoney(stats.paidTotal || 0);
}

function renderJobDetail(job, jobs, rerender) {
  const detail = document.querySelector("#job-detail");
  if (!detail || !job) {
    return;
  }

  detail.classList.remove("empty-state");
  detail.innerHTML = `
    <div class="detail-grid">
      <h3>${job.customerName} - ${job.jobType}</h3>
      <p><strong>Status:</strong> <span class="${statusClass(job.status)}">${statusLabel(job.status)}</span></p>
      <p><strong>Phone:</strong> ${job.phone}</p>
      <p><strong>Email:</strong> ${job.email}</p>
      <p><strong>Budget:</strong> ${job.budget}</p>
      <p><strong>Preferred Date:</strong> ${job.preferredDate}</p>
      <p><strong>Service Area:</strong> ${job.serviceArea}</p>
      <label class="inline-field">
        Quoted Amount
        <input id="quoted-amount-input" type="number" min="0" step="1" value="${Number(job.quotedAmount || 0)}">
      </label>
      <label class="inline-field">
        Paid Amount
        <input id="paid-amount-input" type="number" min="0" step="1" value="${Number(job.paidAmount || 0)}">
      </label>
      <p><strong>Description:</strong> ${job.description}</p>
      <p><strong>Uploaded Photo:</strong> ${job.photoOriginalName || "No photo uploaded."}</p>
      ${job.photoUrl ? `<img class="detail-photo" src="${job.photoUrl}" alt="Uploaded job photo">` : ""}
      <div class="job-actions">
        <button class="btn btn-secondary" data-status="new" type="button">Mark New</button>
        <button class="btn btn-secondary" data-status="contacted" type="button">Mark Contacted</button>
        <button class="btn btn-secondary" data-status="booked" type="button">Mark Booked</button>
        <button class="btn btn-secondary" data-status="done" type="button">Mark Done</button>
      </div>
      <div class="job-actions">
        <button class="btn btn-secondary" data-paid-action="deposit" type="button">Add $50 Paid</button>
        <button class="btn btn-secondary" data-paid-action="full" type="button">Mark Fully Paid</button>
        <button class="btn btn-primary" id="save-amounts-button" type="button">Save Amounts</button>
      </div>
    </div>
  `;

  detail.querySelectorAll("[data-status]").forEach((button) => {
    button.addEventListener("click", async () => {
      const currentJob = jobs.find((item) => item.id === job.id) || job;
      await apiFetch(`/api/admin/jobs/${job.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          status: button.dataset.status,
          quotedAmount: currentJob.quotedAmount,
          paidAmount: currentJob.paidAmount
        })
      });
      rerender(job.id);
    });
  });

  detail.querySelectorAll("[data-paid-action]").forEach((button) => {
    button.addEventListener("click", async () => {
      const quotedAmountInput = detail.querySelector("#quoted-amount-input");
      const paidAmountInput = detail.querySelector("#paid-amount-input");
      const currentQuote = parseMoney(quotedAmountInput.value);
      const currentPaid = parseMoney(paidAmountInput.value);
      const nextPaid = button.dataset.paidAction === "deposit" ? currentPaid + 50 : currentQuote;

      await apiFetch(`/api/admin/jobs/${job.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          status: job.status,
          quotedAmount: currentQuote,
          paidAmount: nextPaid
        })
      });
      rerender(job.id);
    });
  });

  detail.querySelector("#save-amounts-button")?.addEventListener("click", async () => {
    const quotedAmount = parseMoney(detail.querySelector("#quoted-amount-input").value);
    const paidAmount = parseMoney(detail.querySelector("#paid-amount-input").value);

    await apiFetch(`/api/admin/jobs/${job.id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        status: job.status,
        quotedAmount,
        paidAmount
      })
    });
    rerender(job.id);
  });
}

async function renderJobList(selectedId) {
  const list = document.querySelector("#job-list");
  const detail = document.querySelector("#job-detail");

  if (!list || !detail) {
    return;
  }

  const payload = await apiFetch("/api/admin/jobs");
  const jobs = payload.jobs;
  adminState.jobs = jobs;
  renderStats(payload.stats);

  if (jobs.length === 0) {
    list.innerHTML = `
      <div class="detail-card empty-state">
        No job requests yet. Add one from the request page.
      </div>
    `;
    detail.className = "detail-card empty-state";
    detail.textContent = "Select a job from the list to view details.";
    return;
  }

  const activeId = selectedId || jobs[0].id;
  list.innerHTML = jobs
    .map((job) => {
      const activeClass = job.id === activeId ? "job-summary active" : "job-summary";
      return `
        <button class="${activeClass}" data-job-id="${job.id}" type="button">
          <h3>${job.customerName}</h3>
          <div class="meta-row">
            <span>${job.jobType}</span>
            <span>${job.serviceArea}</span>
            <span>${job.preferredDate}</span>
          </div>
          <p>${job.description}</p>
          <div class="meta-row">
            <span class="${statusClass(job.status)}">${statusLabel(job.status)}</span>
            <span class="money">Quote ${formatMoney(job.quotedAmount)}</span>
            <span class="money">Paid ${formatMoney(job.paidAmount)}</span>
          </div>
        </button>
      `;
    })
    .join("");

  const activeJob = jobs.find((job) => job.id === activeId) || jobs[0];
  renderJobDetail(activeJob, jobs, renderJobList);

  list.querySelectorAll("[data-job-id]").forEach((button) => {
    button.addEventListener("click", () => {
      renderJobList(button.dataset.jobId);
    });
  });
}

async function initAdminPage() {
  const loginView = document.querySelector("#admin-login-view");
  const dashboardView = document.querySelector("#admin-dashboard-view");
  const loginForm = document.querySelector("#admin-login-form");
  const feedback = document.querySelector("#admin-login-feedback");

  if (!loginView || !dashboardView) {
    return;
  }

  const session = await apiFetch("/api/admin/session");
  const showDashboard = session.authenticated === true;
  loginView.classList.toggle("hidden", showDashboard);
  dashboardView.classList.toggle("hidden", !showDashboard);

  if (!showDashboard) {
    loginForm?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const password = new FormData(loginForm).get("password");
      try {
        await apiFetch("/api/admin/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ password })
        });
        window.location.reload();
      } catch (error) {
        if (feedback) {
          feedback.textContent = error.message;
          feedback.className = "helper-text error-text";
        }
      }
    });
    return;
  }

  document.querySelector("#admin-logout")?.addEventListener("click", async () => {
    await apiFetch("/api/admin/logout", { method: "POST" });
    window.location.reload();
  });

  document.querySelector("#clear-all-jobs")?.addEventListener("click", async () => {
    await apiFetch("/api/admin/jobs", { method: "DELETE" });
    renderJobList();
  });

  renderJobList();
}

function initPage() {
  initRequestForm();
  initAdminPage().catch((error) => {
    const feedback = document.querySelector("#admin-login-feedback");
    const detail = document.querySelector("#job-detail");
    if (feedback) {
      feedback.textContent = error.message;
      feedback.className = "helper-text error-text";
    }
    if (detail && !feedback) {
      detail.textContent = error.message;
    }
  });
}

document.addEventListener("DOMContentLoaded", initPage);
