// Accounts, cloud favourites, lockers, collections and settings (Supabase).
(() => {
  const box = el("section"), msg = el("p", "", "note"), body = el("div"), shared = el("div", "", "panel");
  box.dataset.page = "account"; shared.hidden = true;
  box.append(el("h1", "Account"), msg, shared, body); $("#main").append(box);
  const link = el("a", "Account"); link.href = "#account"; $('nav a[href="#about"]').before(link);
  route(); markNav();
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const input = (type, label) => { const i = el("input"); i.type = type; i.placeholder = label; i.setAttribute("aria-label", label); return i; };
  const button = (text, run) => {
    const b = el("button", text, "btn"); b.type = "button";
    b.onclick = async () => { b.disabled = true; try { await run(b); } catch (e) { msg.textContent = e.message; } b.disabled = false; };
    return b;
  };
  const check = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
  let db, user, synced = null;

  async function sync() {
    if (!user || !synced) return;
    const now = read("hl-fav", []);
    const added = now.filter(n => !synced.includes(n)), removed = synced.filter(n => !now.includes(n));
    if (added.length) check(await db.from("hl_favorites").upsert(added.map(name => ({ user_id: user.id, name }))));
    if (removed.length) check(await db.from("hl_favorites").delete().eq("user_id", user.id).in("name", removed));
    synced = now;
  }

  async function show() {
    if (!user) {
      const email = input("email", "Email"), pass = input("password", "Password (8+ characters)");
      const login = () => ({ email: email.value.trim(), password: pass.value });
      body.replaceChildren(email, pass,
        button("Log in", async () => { check(await db.auth.signInWithPassword(login())); msg.textContent = ""; }),
        button("Register", async () => {
          if (pass.value.length < 8) throw new Error("Use at least 8 characters.");
          const d = check(await db.auth.signUp({ ...login(), options: { emailRedirectTo: location.origin } }));
          msg.textContent = d.session ? "Account created." : "Check your email to confirm your account.";
        }));
      return;
    }
    const cloud = check(await db.from("hl_favorites").select("name").eq("user_id", user.id)).map(r => r.name);
    // Merge device favourites on this account's first login here, unless they belong to someone else.
    const owner = read("hl-owner", null);
    const local = owner && owner !== user.id ? [] : read("hl-fav", []);
    if (owner && owner !== user.id) { write("hl-presets", []); write("hl-prefs", {}); }
    write("hl-fav", owner === user.id ? cloud : [...new Set([...cloud, ...local])]);
    write("hl-owner", user.id);
    synced = cloud; await sync();
    const profile = check(await db.from("hl_profiles").select("username").eq("id", user.id).maybeSingle());
    const settings = check(await db.from("hl_settings").select("preferences").eq("user_id", user.id).maybeSingle());
    if (settings) write("hl-prefs", settings.preferences);
    const username = input("text", "Username");
    username.value = profile?.username || "";
    const name = input("text", "Locker or collection name"), source = el("select"), open = el("input"), label = el("label"), mine = el("div");
    source.setAttribute("aria-label", "Contents");
    source.append(new Option("Collection of all my favourites", "all"), ...read("hl-presets", []).map((p, i) => new Option("Preset: " + p.name, i)));
    open.type = "checkbox"; label.append(open, " Public ");
    async function list() {
      const rows = check(await db.from("hl_lockers").select("*").eq("user_id", user.id).order("created_at"));
      mine.replaceChildren(...rows.map(r => {
        const row = el("div", "", "panel");
        row.append(el("p", `${r.name} (${r.kind}, ${r.is_public ? "public" : "private"}): ${r.items.join(", ")}`),
          button(r.is_public ? "Make private" : "Make public", async () => { check(await db.from("hl_lockers").update({ is_public: !r.is_public }).eq("id", r.id)); await list(); }),
          button("Delete", async () => { check(await db.from("hl_lockers").delete().eq("id", r.id)); await list(); }));
        if (r.is_public) row.append(button("Copy link", async () => {
          const url = `${location.origin}/?locker=${r.id}#account`;
          try { await navigator.clipboard.writeText(url); msg.textContent = "Link copied."; } catch { msg.textContent = url; }
        }));
        return row;
      }));
    }
    body.replaceChildren(el("p", "Signed in as " + user.email), username,
      button("Save profile", async () => { check(await db.from("hl_profiles").upsert({ id: user.id, username: username.value.trim() || null })); msg.textContent = "Profile saved."; }),
      button("Save notification settings", async () => { check(await db.from("hl_settings").upsert({ user_id: user.id, preferences: read("hl-prefs", {}) })); msg.textContent = "Settings saved."; }),
      el("h2", "My lockers and collections"), name, source, label,
      button("Create", async () => {
        const all = source.value === "all";
        const items = (all ? read("hl-fav", []) : read("hl-presets", [])[source.value].items).filter(Boolean);
        check(await db.from("hl_lockers").insert({ name: name.value.trim() || "My locker", kind: all ? "collection" : "locker", items, is_public: open.checked }));
        await list();
      }),
      mine, button("Log out", async () => { await sync(); check(await db.auth.signOut()); write("hl-fav", []); write("hl-presets", []); write("hl-prefs", {}); msg.textContent = "Logged out."; }));
    await list();
  }

  async function start() {
    const config = await (await fetch("/config")).json();
    if (!config.url) { msg.textContent = "Accounts are not set up yet."; return; }
    await new Promise((ok, fail) => {
      const s = el("script");
      s.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js";
      s.onload = ok; s.onerror = () => fail(new Error("Could not load the account library."));
      document.head.append(s);
    });
    db = window.supabase.createClient(config.url, config.key);
    const id = new URLSearchParams(location.search).get("locker");
    if (id) {
      const r = check(await db.from("hl_lockers").select("name, items").eq("id", id).maybeSingle());
      shared.hidden = false;
      shared.replaceChildren(el("h2", r ? r.name : "Locker not found or private"), el("p", r ? r.items.join(", ") : ""));
    }
    let current;
    db.auth.onAuthStateChange((event, session) => setTimeout(() => {
      const next = session?.user || null;
      if (current !== undefined && next?.id === current) return;
      user = next; current = next?.id || null; synced = null;
      show().catch(e => msg.textContent = e.message);
    }));
    setInterval(() => sync().catch(e => msg.textContent = "Sync failed: " + e.message), 3000);
  }
  start().catch(e => msg.textContent = e.message);
})();
