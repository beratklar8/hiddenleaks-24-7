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
  window.hl = { get db() { return db; }, get user() { return user; } };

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
    let profile = check(await db.from("hl_profiles").select("username, avatar_path").eq("id", user.id).maybeSingle());
    const settings = check(await db.from("hl_settings").select("preferences").eq("user_id", user.id).maybeSingle());
    if (settings) write("hl-prefs", settings.preferences);
    const bucket = db.storage.from("hl-avatars"), photoUrl = p => bucket.getPublicUrl(p).data.publicUrl;
    const avatar = el("img"), file = input("file", "Profile picture"), navImg = link.querySelector("img") || link.prepend(el("img")) || link.querySelector("img");
    avatar.width = avatar.height = navImg.width = navImg.height = 64; navImg.width = navImg.height = 22;
    avatar.alt = "Your profile picture"; navImg.alt = ""; avatar.style.borderRadius = navImg.style.borderRadius = "50%"; navImg.style.verticalAlign = "middle"; navImg.style.marginRight = "6px";
    file.accept = "image/png,image/jpeg,image/webp";
    const showPhoto = () => { const u = profile?.avatar_path ? photoUrl(profile.avatar_path) : ""; avatar.src = navImg.src = u; avatar.hidden = navImg.hidden = !u; };
    showPhoto();
    const wish = el("div");
    const drawWish = async () => {
      const rows = check(await db.from("hl_wishlist").select("name").eq("user_id", user.id).order("created_at"));
      wish.replaceChildren(...(rows.length ? rows.map(r => {
        const p = el("p", r.name + " ");
        p.append(button("Remove", async () => { check(await db.from("hl_wishlist").delete().eq("user_id", user.id).eq("name", r.name)); await drawWish(); }));
        return p;
      }) : [el("p", "Your wishlist is empty. Add items from any cosmetic pop-up.")]));
    };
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
    body.replaceChildren(el("p", "Signed in as " + user.email), avatar, file,
      button("Upload picture", async () => {
        const f = file.files[0], ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[f?.type];
        if (!f) throw new Error("Choose a picture first.");
        if (!ext) throw new Error("Use a PNG, JPG or WebP picture.");
        if (f.size > 1048576) throw new Error("The picture must be smaller than 1 MB.");
        const path = `${user.id}/avatar-${Date.now()}.${ext}`;
        check(await bucket.upload(path, f, { contentType: f.type }));
        check(await db.from("hl_profiles").upsert({ id: user.id, avatar_path: path }));
        if (profile?.avatar_path) await bucket.remove([profile.avatar_path]);
        profile = { ...profile, avatar_path: path }; showPhoto(); msg.textContent = "Picture saved.";
      }), username,
      button("Save profile", async () => { check(await db.from("hl_profiles").upsert({ id: user.id, username: username.value.trim() || null })); msg.textContent = "Profile saved."; }),
      button("Save notification settings", async () => { check(await db.from("hl_settings").upsert({ user_id: user.id, preferences: read("hl-prefs", {}) })); msg.textContent = "Settings saved."; }),
      el("h2", "My lockers and collections"), name, source, label,
      button("Create", async () => {
        const all = source.value === "all";
        const items = (all ? read("hl-fav", []) : read("hl-presets", [])[source.value].items).filter(Boolean);
        check(await db.from("hl_lockers").insert({ name: name.value.trim() || "My locker", kind: all ? "collection" : "locker", items, is_public: open.checked }));
        await list();
      }),
      el("h2", "Wishlist"), wish, mine, button("Log out", async () => { await sync(); check(await db.auth.signOut()); write("hl-fav", []); write("hl-presets", []); write("hl-prefs", {}); msg.textContent = "Logged out."; }));
    await list(); await drawWish();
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
