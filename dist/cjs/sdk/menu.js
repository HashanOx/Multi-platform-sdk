"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.collect = collect;
exports.box = box;
exports.renderText = renderText;
exports.renderSections = renderSections;
exports.fillTemplate = fillTemplate;
exports.paginate = paginate;
exports.pageId = pageId;
exports.parsePageId = parsePageId;
exports.renderPage = renderPage;
exports.pageKeyboard = pageKeyboard;
function normPlugin(pl, index) {
    const rawTag = pl.tags || pl.category || "misc";
    const tag = String(Array.isArray(rawTag) ? rawTag[0] : rawTag);
    let help = [];
    if (Array.isArray(pl.help))
        help = pl.help.map(String);
    else if (typeof pl.help === "string")
        help = [pl.help];
    else if (Array.isArray(pl.command))
        help = pl.command.map(String);
    else if (typeof pl.command === "string")
        help = [pl.command];
    else if (Array.isArray(pl.names))
        help = pl.names.map(String);
    else if (typeof pl.names === "string")
        help = [pl.names];
    else if (Array.isArray(pl.name))
        help = pl.name.map(String);
    else if (typeof pl.name === "string")
        help = [pl.name];
    else if (typeof pl.description === "string" && pl.description)
        help = [pl.description];
    return { tag, help: help.map(String), use: pl.use || "", file: pl.filePath || pl.file || `#${index}` };
}
function collect(plugins, opts = {}) {
    const hidden = new Set([...(opts.hidden || []), ...(opts.hide || [])]);
    const disabled = new Set([...(opts.disabled || []), ...(opts.disable || [])]);
    const list = Array.isArray(plugins)
        ? plugins
        : [
            ...(typeof plugins.values === "function"
                ? plugins.values()
                : plugins)
        ];
    const category = {};
    list.forEach((pl, i) => {
        if (!pl)
            return;
        const n = normPlugin(pl, i);
        if (!n.tag || hidden.has(n.tag))
            return;
        if (disabled.has(n.file))
            return;
        if (!category[n.tag])
            category[n.tag] = [];
        for (const command of n.help)
            category[n.tag].push({ command, use: n.use });
    });
    const tags = Object.keys(category).sort();
    for (const t of tags)
        category[t].sort((a, b) => a.command.localeCompare(b.command));
    return { tags, category };
}
function box(items, prefix) {
    const list = items || [];
    return list
        .map((o, i) => {
        let b = "│";
        if (list.length === 1)
            b = "–";
        else if (i === 0)
            b = "┌";
        else if (i === list.length - 1)
            b = "└";
        return `${b}  ◦  ${prefix}${o.command}${o.use ? ` *${o.use}*` : ""}`;
    })
        .join("\n");
}
function renderText(collected, opts = {}) {
    const prefix = opts.prefix || ".";
    let txt = (opts.header || "") + "\n\n";
    for (const tag of collected.tags) {
        txt += `乂  *${tag.toUpperCase().split("").join(" ")}*\n\n`;
        txt += box(collected.category[tag], prefix) + "\n\n";
    }
    txt += opts.footer || "";
    return txt;
}
function renderSections(collected, opts = {}) {
    const prefix = opts.prefix || ".";
    return collected.tags.map((tag) => ({
        title: tag,
        rows: collected.category[tag].map((o) => ({
            title: o.command,
            description: o.use || `${collected.category[tag].length} commands`,
            id: prefix + o.command
        }))
    }));
}
function fillTemplate(msg, vars) {
    let s = String(msg || "");
    for (const k of Object.keys(vars || {}))
        s = s.split("+" + k).join(String(vars[k]));
    return s;
}
function paginate(items, page = 1, perPage = 8) {
    const list = items || [];
    const size = Math.max(1, Number(perPage) || 8);
    const totalPages = Math.max(1, Math.ceil(list.length / size));
    const current = Math.min(totalPages, Math.max(1, Number(page) || 1));
    const start = (current - 1) * size;
    return { items: list.slice(start, start + size), page: current, totalPages, total: list.length };
}
function pageId(tag, page, prefix = ".") {
    return `${prefix}menu:page:${tag}:${page}`;
}
function parsePageId(id) {
    const m = String(id || "").match(/^(.*)menu:page:(.+):(\d+)$/);
    if (!m)
        return null;
    return { tag: m[2], page: Number(m[3]) };
}
function renderPage(collected, opts = {}) {
    const prefix = opts.prefix || ".";
    const tag = opts.tag || collected.tags[0] || "misc";
    const items = collected.category[tag] || [];
    const pager = paginate(items, opts.page, opts.perPage);
    let text = (opts.header || "") + "\n\n";
    text += `乂  *${tag.toUpperCase().split("").join(" ")} (${pager.page}/${pager.totalPages})*\n\n`;
    text += box(pager.items, prefix) + "\n\n";
    text += opts.footer || "";
    const buttons = [];
    if (pager.page > 1)
        buttons.push({ id: pageId(tag, pager.page - 1, prefix), text: "◀ Prev" });
    if (pager.page < pager.totalPages)
        buttons.push({ id: pageId(tag, pager.page + 1, prefix), text: "Next ▶" });
    return { text, buttons, page: pager.page, totalPages: pager.totalPages };
}
function pageKeyboard(paged) {
    return {
        inline_keyboard: paged.buttons.map((b) => [{ text: b.text, callback_data: b.id }])
    };
}
