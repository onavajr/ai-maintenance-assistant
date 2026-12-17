function positive(value, max = 1000000) {
    if (!['number','string'].includes(typeof value)) return null;
    if (typeof value === 'string' && !/^\d+$/.test(value)) return null;
    const n = Number(value); return Number.isSafeInteger(n) && n > 0 && n <= max ? n : null;
}
function config(env = process.env) {
    // No chargeable calls unless explicitly activated by the operator after price review.
    const requestCredits = positive(env.MA_AI_REQUEST_CREDITS);
    const globalDailyLimit = positive(env.MA_AI_GLOBAL_DAILY_LIMIT);
    const visionCredits = positive(env.MA_AI_VISION_EXTRA_CREDITS);
    const webSearchCredits = positive(env.MA_AI_WEB_SEARCH_EXTRA_CREDITS);
    const base = { enabled: env.MA_ENABLE_PAID_AI === 'true' && env.MA_AI_PRICE_REVIEWED === 'true' && Boolean(env.OPENAI_API_KEY) && Boolean(requestCredits && globalDailyLimit && globalDailyLimit >= requestCredits), requestCredits, globalDailyLimit };
    return { ...base, visionCredits, webSearchCredits,
        visionEnabled: Boolean(base.enabled && env.MA_ENABLE_AI_VISION === "true" && visionCredits && requestCredits + visionCredits <= globalDailyLimit),
        webSearchEnabled: Boolean(base.enabled && env.MA_ENABLE_AI_WEB_SEARCH === "true" && webSearchCredits && requestCredits + webSearchCredits <= globalDailyLimit) };
}
function quote(cfg, media) {
    if (!cfg.enabled || (media.image && !cfg.visionEnabled) || (media.webSearch && !cfg.webSearchEnabled)) return null;
    const cost = cfg.requestCredits + (media.image ? cfg.visionCredits : 0) + (media.webSearch ? cfg.webSearchCredits : 0);
    return positive(cost) && cost <= cfg.globalDailyLimit ? cost : null;
}
function reservation(account, cost, now = new Date()) {
    const period = now.toISOString().slice(0,7);
    const used = account?.period === period ? account.periodUsed : 0;
    if (!account || account.plan !== 'paid' || !account.activeUntil || !Number.isFinite(new Date(account.activeUntil).getTime()) || new Date(account.activeUntil) <= now || !positive(cost) || !Number.isSafeInteger(account.balance) || !Number.isSafeInteger(account.monthlyLimit) || !Number.isSafeInteger(used) || used < 0 || account.balance < cost || used + cost > account.monthlyLimit) return null;
    return { period, periodUsed: used + cost, balance: account.balance - cost };
}
module.exports = { positive, config, reservation, quote };
