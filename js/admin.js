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

  let tasksContainer;

  function ensureTasksContainer() {
    if (!tasksContainer) {
      tasksContainer = document.createElement("div");
      tasksContainer.className = "tasks-container";
      const section = dashboard.querySelector(".admin-data");
      (section || dashboard).appendChild(tasksContainer);
    }
    return tasksContainer;
  }

  function setNotice(message, isError = false) {
    let notice = document.getElementById("admin-data-notice");
    if (!notice) {
      notice = document.createElement("p");
      notice.id = "admin-data-notice";
      notice.setAttribute("role", "status");
      notice.style.cssText = "padding:13px 15px;margin:18px 0;border:1px solid #65502f;border-radius:8px;color:#f0cc8c;background:#211c14;font-size:13px;line-height:1.6";
      const section = dashboard.querySelector(".admin-data");
      (section || dashboard).appendChild(notice);
    }
    notice.textContent = message;
    notice.style.borderColor = isError ? "#8b4942" : "#65502f";
    notice.style.color = isError ? "#ffc2bd" : "#f0cc8c";
  }

  function clearNotice() {
    document.getElementById("admin-data-notice")?.remove();
  }

  function showDashboard() {
    loginBox.classList.add("hidden");
    dashboard.classList.remove("hidden");
    ensureTasksContainer();
    loadDashboardData();
  }

  loginBtn.addEventListener("click", async () => {
    const username = usernameInput.value.trim();
    const password = passwordInput.value;
    if (!username || !password) {
      loginError.textContent = "Enter username & password";
      return;
    }

    loginBtn.disabled = true;
    loginError.textContent = "";
    try {
      const { data, error } = await supabase.from("admins")
        .select("username")
        .eq("username", username)
        .eq("password", password)
        .maybeSingle();

      if (error) throw error;
      if (!data) {
        loginError.textContent = "Invalid credentials";
        return;
      }
      localStorage.setItem("adminUser", username);
      showDashboard();
    } catch (error) {
      loginError.textContent = "Admin sign-in failed: " + error.message;
    } finally {
      loginBtn.disabled = false;
    }
  });

  logoutBtn.addEventListener("click", () => {
    localStorage.removeItem("adminUser");
    dashboard.classList.add("hidden");
    loginBox.classList.remove("hidden");
  });

  async function loadDashboardData() {
    clearNotice();
    const container = ensureTasksContainer();
    container.textContent = "Loading contribution submissions…";

    // Load the task queue independently. A metrics failure must never prevent
    // pending submissions from being displayed.
    let tasks = null;
    try {
      // Select all columns: the live tasks schema may not include optional
      // display fields such as image_url.
      const taskResult = await supabase.from("tasks")
        .select("*")
        .order("created_at", { ascending: false });

      if (taskResult.error) {
        container.textContent = "Submissions could not be loaded.";
        setNotice("Could not load submissions: " + taskResult.error.message, true);
      } else {
        tasks = taskResult.data || [];
        renderTaskTables(tasks);
      }
    } catch (error) {
      container.textContent = "Submissions could not be loaded.";
      setNotice("A connection error stopped the submissions from loading: " + (error?.message || String(error)), true);
    }

    try { loadMetrics(tasks); } catch (error) {
      setNotice("Submissions loaded, but the summary could not be displayed: " + (error?.message || String(error)), true);
    }
    try { await loadAnalytics(); } catch (error) {
      setNotice("Submissions loaded. Today's analytics could not be refreshed: " + (error?.message || String(error)), true);
    }
  }

  function loadMetrics(tasks) {
    let metrics = dashboard.querySelector(".metrics");
    if (!metrics) {
      metrics = document.createElement("div");
      metrics.className = "metrics";
      const welcome = dashboard.querySelector(".admin-welcome");
      dashboard.insertBefore(metrics, welcome ? welcome.nextSibling : dashboard.firstChild);
    }

    const pendingCount = tasks ? tasks.filter(task => task.status === "pending").length : "—";
    const approvedCount = tasks ? tasks.filter(task => task.status === "approved").length : "—";
    metrics.replaceChildren();

    [
      ["TOTAL SUBMISSIONS", tasks ? tasks.length : "Unavailable"],
      ["PENDING REVIEW", pendingCount],
      ["APPROVED", approvedCount]
    ].forEach(([label, value]) => {
      const card = document.createElement("article");
      card.className = "card";
      const heading = document.createElement("h3");
      heading.textContent = label;
      const number = document.createElement("p");
      number.textContent = String(value);
      card.append(heading, number);
      metrics.appendChild(card);
    });
  }

  function readableContent(task) {
    const raw = task.content ?? "";
    if (typeof raw !== "string") return JSON.stringify(raw);
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return Object.entries(parsed)
          .filter(([key, value]) => key !== "screenshot_url" && value != null && value !== "")
          .map(([key, value]) => key.replaceAll("_", " ") + ": " + value)
          .join(" | ");
      }
    } catch (_) {}
    return raw || task.image_url || "—";
  }

  function addCell(row, value) {
    const cell = document.createElement("td");
    cell.textContent = value == null || value === "" ? "—" : String(value);
    row.appendChild(cell);
    return cell;
  }

  function renderTaskTables(tasks) {
    const container = ensureTasksContainer();
    container.replaceChildren();

    const pending = tasks.filter(task => task.status === "pending");
    const approved = tasks.filter(task => task.status === "approved");

    container.appendChild(buildTaskTable("Pending tasks", pending, true));
    container.appendChild(buildTaskTable("Approved tasks", approved, false));

    if (!pending.length) {
      const empty = document.createElement("p");
      empty.className = "admin-empty-state";
      empty.textContent = "There are currently no pending submissions.";
      container.insertBefore(empty, container.firstChild);
    }
  }

  function buildTaskTable(title, tasks, canApprove) {
    const wrapper = document.createElement("section");
    wrapper.className = "task-table-wrapper";
    const heading = document.createElement("h3");
    heading.textContent = title + " (" + tasks.length + ")";
    wrapper.appendChild(heading);

    if (!tasks.length) {
      const empty = document.createElement("p");
      empty.textContent = "Nothing to show here yet.";
      empty.style.cssText = "color:#929994;font-size:13px";
      wrapper.appendChild(empty);
      return wrapper;
    }

    const table = document.createElement("table");
    const head = document.createElement("thead");
    const headerRow = document.createElement("tr");
    ["User ID", "Contribution", "Submission details", "Submitted", "Status", ...(canApprove ? ["Action"] : [])]
      .forEach(label => {
        const th = document.createElement("th");
        th.textContent = label;
        headerRow.appendChild(th);
      });
    head.appendChild(headerRow);
    table.appendChild(head);

    const body = document.createElement("tbody");
    tasks.forEach(task => {
      const row = document.createElement("tr");
      addCell(row, task.user_id);
      addCell(row, task.task_type);
      const detailsCell = addCell(row, readableContent(task));
      const screenshotUrl = (() => {
        try { return JSON.parse(task.content || "{}").screenshot_url; } catch (_) { return task.image_url; }
      })();
      if (screenshotUrl) {
        const link = document.createElement("a");
        link.href = screenshotUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = " View screenshot";
        link.style.color = "#d4a254";
        detailsCell.appendChild(link);
      }
      addCell(row, task.created_at ? new Date(task.created_at).toLocaleString() : "—");
      addCell(row, task.status);

      if (canApprove) {
        const actionCell = document.createElement("td");
        const approve = document.createElement("button");
        approve.className = "approve-btn";
        approve.textContent = "Approve";
        approve.addEventListener("click", () => approveTask(task.id, approve));
        actionCell.appendChild(approve);
        row.appendChild(actionCell);
      }
      body.appendChild(row);
    });
    table.appendChild(body);
    wrapper.appendChild(table);
    return wrapper;
  }

  async function approveTask(taskId, button) {
    button.disabled = true;
    button.textContent = "Approving…";
    const { error } = await supabase.rpc("approve_task", { task_id: Number(taskId) });
    if (error) {
      alert("Failed to approve task: " + error.message);
      button.disabled = false;
      button.textContent = "Approve";
      return;
    }
    await loadDashboardData();
  }

  async function loadAnalytics() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = today.toISOString();

    const [approved, signups] = await Promise.all([
      supabase.from("tasks").select("id", { count: "exact", head: true })
        .eq("status", "approved").gte("approved_at", start),
      supabase.from("profiles").select("id", { count: "exact", head: true })
        .gte("created_at", start)
    ]);

    const approvedEl = document.getElementById("approved-today");
    const signupsEl = document.getElementById("signups-today");
    if (approvedEl) approvedEl.textContent = approved.error ? "—" : String(approved.count || 0);
    if (signupsEl) signupsEl.textContent = signups.error ? "—" : String(signups.count || 0);
  }

  if (localStorage.getItem("adminUser")) showDashboard();
});
