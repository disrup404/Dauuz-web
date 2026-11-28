document.addEventListener("DOMContentLoaded", () => {
  const supabaseUrl = "https://ydeczzyvfgwwmfornfef.supabase.co";
  const supabaseKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlkZWN6enl2Zmd3d21mb3JuZmVmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njc5Njc1ODksImV4cCI6MjA4MzU0MzU4OX0.IBNkcqDJtQSurdKaic94iRrc4NYnO8m1e1bQzbkkstc";
  const supabase = window.supabase.createClient(supabaseUrl, supabaseKey);

  const loginBox = document.getElementById("login-box");
  const dashboard = document.getElementById("dashboard");
  const loginError = document.getElementById("login-error");
  const usernameInput = document.getElementById("admin-username");
  const passwordInput = document.getElementById("admin-password");
  const loginBtn = document.getElementById("login-btn");
  const logoutBtn = document.getElementById("logout-btn");

  let currentPendingCount = 0;
  let adminCredentials = null;

  async function adminRequest(payload) {
    const { data, error } = await supabase.functions.invoke("admin-tasks", {
      body: { ...adminCredentials, ...payload }
    });
    if (error) throw new Error(data?.error || error.message || "Admin request failed.");
    if (data?.error) throw new Error(data.error);
    return data;
  }

  loginBtn.addEventListener("click", async () => {
    const username = usernameInput.value.trim();
    const password = passwordInput.value.trim();
    if (!username || !password) {
      loginError.textContent = "Enter username & password";
      return;
    }

    adminCredentials = { username, password };
    loginBtn.disabled = true;
    loginError.textContent = "Verifying...";
    try {
      await adminRequest({ action: "list" });
      loginError.textContent = "";
      showDashboard();
    } catch (error) {
      adminCredentials = null;
      loginError.textContent = error.message === "Invalid administrator credentials."
        ? "Invalid credentials"
        : error.message;
    } finally {
      loginBtn.disabled = false;
    }
  });

  logoutBtn.addEventListener("click", () => {
    adminCredentials = null;
    dashboard.classList.add("hidden");
    loginBox.classList.remove("hidden");
  });

  async function showDashboard() {
    loginBox.classList.add("hidden");
    dashboard.classList.remove("hidden");

    // Load the task queue first. A failure in an unrelated metric must never
    // prevent administrators from seeing submitted tasks.
    const taskResult = await loadTasks();
    currentPendingCount = taskResult.pendingCount;
    await loadMetrics();
    await loadAnalytics();
    animateCards();
    animateTasks();
  }

  function createMetricsContainer() {
    const div = document.createElement("div");
    div.className = "metrics";
    dashboard.insertBefore(div, dashboard.firstChild);
    return div;
  }

  async function loadMetrics() {
    const metricsContainer = document.querySelector(".metrics") || createMetricsContainer();
    const [usersRes, ritualsRes, profilesRes] = await Promise.all([
      supabase.from("profiles").select("id", { count: "exact", head: true }),
      supabase.from("daily_rituals").select("id", { count: "exact", head: true }),
      supabase.from("profiles").select("balance")
    ]);

    const totalUsers = usersRes.error ? "—" : (usersRes.count ?? 0);
    const ritualsCompleted = ritualsRes.error ? "—" : (ritualsRes.count ?? 0);
    const totalDUZ = profilesRes.error
      ? "—"
      : (profilesRes.data || []).reduce((sum, user) => sum + (Number(user.balance) || 0), 0).toFixed(3);

    metricsContainer.replaceChildren();
    [
      ["Total Users", totalUsers],
      ["Rituals Completed", ritualsCompleted],
      ["Total DUZ", totalDUZ],
      ["Pending Tasks", currentPendingCount]
    ].forEach(([label, value]) => {
      const card = document.createElement("div");
      card.className = "card";
      const heading = document.createElement("h3");
      heading.textContent = label;
      const number = document.createElement("p");
      number.textContent = value;
      card.append(heading, number);
      metricsContainer.appendChild(card);
    });

    [usersRes, ritualsRes, profilesRes].forEach((result, index) => {
      if (result.error) console.error("Admin metric query failed:", index, result.error);
    });
  }

  function makeCell(value) {
    const td = document.createElement("td");
    td.textContent = value == null ? "" : String(value);
    return td;
  }

  function describeTaskContent(task) {
    const raw = task.content ?? task.image_url ?? "";
    if (task.task_type === "Awareness" && typeof raw === "string") {
      try {
        const details = JSON.parse(raw);
        const parts = [];
        if (details.x_username) parts.push("X: @" + details.x_username);
        if (details.post_url) parts.push("Post: " + details.post_url);
        if (details.screenshot_url) parts.push("Screenshot: " + details.screenshot_url);
        if (parts.length) return parts.join(" | ");
      } catch (_) {
        // Older submissions may contain plain text rather than JSON.
      }
    }
    return typeof raw === "string" ? raw : JSON.stringify(raw);
  }

  function appendTaskRows(tbody, tasks, isPending) {
    tasks.forEach(task => {
      const row = document.createElement("tr");
      row.append(
        makeCell(task.user_id),
        makeCell(task.task_type),
        makeCell(describeTaskContent(task)),
        makeCell(task.status)
      );

      const actionCell = document.createElement("td");
      if (isPending) {
        const approveButton = document.createElement("button");
        approveButton.className = "approve-btn";
        approveButton.textContent = "Approve";
        approveButton.addEventListener("click", () => approveTask(task.id));
        actionCell.appendChild(approveButton);
      }
      row.appendChild(actionCell);

      const deleteCell = document.createElement("td");
      const deleteButton = document.createElement("button");
      deleteButton.className = "delete-btn";
      deleteButton.textContent = "Delete";
      deleteButton.addEventListener("click", () => deleteTask(task.id, row));
      deleteCell.appendChild(deleteButton);
      row.appendChild(deleteCell);
      tbody.appendChild(row);
    });
  }

  async function loadTasks() {
    let tasksContainer = document.querySelector(".tasks-container");
    if (!tasksContainer) {
      tasksContainer = document.createElement("div");
      tasksContainer.className = "tasks-container";
      dashboard.appendChild(tasksContainer);
    }
    tasksContainer.replaceChildren();

    // Page through the table so a large queue isn't silently cut off by
    // Supabase's default response limit.
    const allTasks = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      try {
        const result = await adminRequest({ action: "list" });
        allTasks.push(...(result.tasks || []));
        break;
      } catch (error) {
        const message = document.createElement("p");
        message.className = "task-load-error";
        message.textContent = "Could not load submitted tasks: " + error.message;
        tasksContainer.appendChild(message);
        console.error("Admin task query failed:", error);
        return { pendingCount: 0, totalCount: 0, error };
      }
    }

    const pending = allTasks.filter(task => String(task.status || "").trim().toLowerCase() === "pending");
    const approved = allTasks.filter(task => String(task.status || "").trim().toLowerCase() === "approved");
    const otherStatuses = allTasks.filter(task => {
      const status = String(task.status || "").trim().toLowerCase();
      return status !== "pending" && status !== "approved";
    });

    const pendingWrapper = document.createElement("div");
    pendingWrapper.className = "task-table-wrapper";
    const pendingHeading = document.createElement("h3");
    pendingHeading.textContent = "Pending Tasks (" + pending.length + ")";
    pendingWrapper.appendChild(pendingHeading);

    if (pending.length) {
      const table = document.createElement("table");
      table.innerHTML = "<thead><tr><th>User</th><th>Task</th><th>Content</th><th>Status</th><th>Approve</th><th>Delete</th></tr></thead><tbody></tbody>";
      appendTaskRows(table.querySelector("tbody"), pending, true);
      pendingWrapper.appendChild(table);
    } else {
      const empty = document.createElement("p");
      empty.textContent = allTasks.length
        ? "No tasks have status 'pending'. " + otherStatuses.length + " task(s) have another status."
        : "No task records were returned by Supabase. If submissions exist, check the tasks table SELECT policy and the project/key configured here.";
      pendingWrapper.appendChild(empty);
    }
    tasksContainer.appendChild(pendingWrapper);

    const approvedWrapper = document.createElement("div");
    approvedWrapper.className = "task-table-wrapper";
    const approvedHeading = document.createElement("h3");
    approvedHeading.textContent = "Approved Tasks (" + approved.length + ")";
    approvedWrapper.appendChild(approvedHeading);
    if (approved.length) {
      const table = document.createElement("table");
      table.innerHTML = "<thead><tr><th>User</th><th>Task</th><th>Content</th><th>Status</th><th></th><th>Delete</th></tr></thead><tbody></tbody>";
      appendTaskRows(table.querySelector("tbody"), approved, false);
      approvedWrapper.appendChild(table);
    }
    tasksContainer.appendChild(approvedWrapper);

    if (otherStatuses.length) {
      const note = document.createElement("p");
      note.textContent = "Other task statuses found: " + [...new Set(otherStatuses.map(task => String(task.status || "(empty)")))].join(", ");
      tasksContainer.appendChild(note);
    }

    return { pendingCount: pending.length, totalCount: allTasks.length };
  }

  async function approveTask(taskId) {
    try {
      await adminRequest({ action: "approve", taskId });
    } catch (error) {
      alert("Failed to approve task: " + error.message);
      return;
    }
    const result = await loadTasks();
    currentPendingCount = result.pendingCount;
    await loadMetrics();
    await loadAnalytics();
    animateCards();
    animateTasks();
  }

  async function deleteTask(taskId, row) {
    try {
      await adminRequest({ action: "delete", taskId });
    } catch (error) {
      alert("Failed to delete task: " + error.message);
      return;
    }
    row.remove();
    const result = await loadTasks();
    currentPendingCount = result.pendingCount;
    await loadMetrics();
    animateCards();
    animateTasks();
  }

  async function loadAnalytics() {
    const today = new Date().toISOString().split("T")[0];
    const [approvedRes, signupsRes] = await Promise.all([
      supabase.from("tasks").select("id", { count: "exact", head: true })
        .eq("status", "approved").gte("approved_at", today),
      supabase.from("profiles").select("id", { count: "exact", head: true })
        .gte("created_at", today)
    ]);

    const approvedEl = document.getElementById("approved-today");
    const signupsEl = document.getElementById("signups-today");
    if (approvedEl) approvedEl.textContent = approvedRes.error ? "—" : (approvedRes.count ?? 0);
    if (signupsEl) signupsEl.textContent = signupsRes.error ? "—" : (signupsRes.count ?? 0);
    if (approvedRes.error) console.error("Approved-today query failed:", approvedRes.error);
    if (signupsRes.error) console.error("Signup-today query failed:", signupsRes.error);
  }

  function animateCards() {
    document.querySelectorAll(".card").forEach((element, index) => {
      setTimeout(() => { element.style.opacity = "1"; }, index * 100);
      element.style.transform = "scale(1)";
    });
  }

  function animateTasks() {
    document.querySelectorAll(".task-table-wrapper").forEach((element, index) => {
      setTimeout(() => { element.style.opacity = "1"; }, index * 150);
      element.style.transform = "scale(1)";
    });
  }
});