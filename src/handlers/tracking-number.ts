import { Composer } from "grammy";
import type { Ctx } from "../bot.js";
import {
  registerMainMenuItem,
  inlineButton,
  inlineKeyboard,
} from "../toolkit/index.js";
import {
  saveTrackingRequest,
  getUserTrackingNumbers,
  getTrackingRequest,
  updateTrackingStatus,
  getLatestStatus,
  type TrackingRequest,
} from "../store.js";
import {
  detectCourier,
  fetchTrackingStatus,
  formatStatus,
} from "../courier.js";

registerMainMenuItem({ label: "📦 Track a package", data: "track:menu", order: 10 });

const composer = new Composer<Ctx>();

composer.callbackQuery("track:menu", async (ctx) => {
  await ctx.answerCallbackQuery();
  await ctx.editMessageText(
    "📦 Package tracking\n\nTap a button below to get started.",
    {
      reply_markup: inlineKeyboard([
        [inlineButton("Track new package", "track:new")],
        [inlineButton("My packages", "track:list")],
        [inlineButton("Check status", "track:check")],
        [inlineButton("⬅️ Back to menu", "menu:main")],
      ]),
    },
  );
});

composer.callbackQuery("track:new", async (ctx) => {
  await ctx.answerCallbackQuery();
  await ctx.editMessageText(
    "Send the tracking number below.\n\nYou can include a courier prefix (e.g. UPS-, DHL-, USPS-), or just send the number and I'll try to detect the courier.",
    {
      reply_markup: inlineKeyboard([
        [inlineButton("⬅️ Back", "track:menu")],
      ]),
    },
  );
  (ctx.session as Record<string, unknown>).step = "awaiting_tracking";
});

composer.on("message:text", async (ctx, next) => {
  if (!ctx.from) return next();
  if (ctx.message.text.startsWith("/")) return next();
  const step = (ctx.session as Record<string, unknown>).step;
  if (step !== "awaiting_tracking") {
    return next();
  }

  const text = ctx.message.text.trim();
  if (text.length < 3) {
    await ctx.reply(
      "That doesn't look like a valid tracking number. Please try again.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Track new package", "track:new")],
        ]),
      },
    );
    return;
  }

  const courier = detectCourier(text);

  const request: TrackingRequest = {
    tracking_number: text,
    courier,
    telegram_user_id: ctx.from.id,
    created_at: Date.now(),
  };
  await saveTrackingRequest(request);
  (ctx.session as Record<string, unknown>).step = undefined;

  if (courier === "unknown") {
    await ctx.reply(
      `📦 Registered ${text}.\n\nI couldn't auto-detect the courier. I'll keep checking for updates.`,
      {
        reply_markup: inlineKeyboard([
          [inlineButton("My packages", "track:list")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      },
    );
    return;
  }

  try {
    const status = await fetchTrackingStatus(text, courier);
    await updateTrackingStatus(text, status);
    await ctx.reply(
      formatStatus(text, courier, status),
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Refresh", `track:refresh:${text}`)],
          [inlineButton("My packages", "track:list")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      },
    );
  } catch {
    await ctx.reply(
      `📦 ${text} registered with ${courier}.\n\nCouldn't fetch the latest status right now. I'll notify you when it updates.`,
      {
        reply_markup: inlineKeyboard([
          [inlineButton("My packages", "track:list")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      },
    );
  }
});

composer.callbackQuery("track:list", async (ctx) => {
  await ctx.answerCallbackQuery();
  const userId = ctx.from?.id ?? 0;
  const numbers = await getUserTrackingNumbers(userId);
  if (numbers.length === 0) {
    await ctx.editMessageText(
      "No packages tracked yet.\n\nTap Track new package to add one.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Track new package", "track:new")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      },
    );
    return;
  }

  const rows: ReturnType<typeof inlineButton>[][] = [];
  for (const num of numbers.slice(0, 10)) {
    const status = await getLatestStatus(num);
    const label = status ? `${num} — ${status.status_text}` : num;
    rows.push([inlineButton(label, `track:status:${num}`)]);
  }
  if (numbers.length > 10) {
    rows.push([inlineButton(`${numbers.length - 10} more…`, "track:list:2")]);
  }
  rows.push([inlineButton("Track new package", "track:new")]);
  rows.push([inlineButton("⬅️ Back to menu", "menu:main")]);

  await ctx.editMessageText(
    `📦 Your tracked packages (${numbers.length})`,
    { reply_markup: inlineKeyboard(rows) },
  );
});

composer.callbackQuery("track:check", async (ctx) => {
  await ctx.answerCallbackQuery();
  if (!ctx.from) return;
  const numbers = await getUserTrackingNumbers(ctx.from.id);
  if (numbers.length === 0) {
    await ctx.editMessageText(
      "No packages to check.\n\nTrack a package first.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Track new package", "track:new")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      },
    );
    return;
  }

  const rows: ReturnType<typeof inlineButton>[][] = numbers.map((num) => [
    inlineButton(num, `track:refresh:${num}`),
  ]);
  rows.push([inlineButton("⬅️ Back to menu", "menu:main")]);

  await ctx.editMessageText(
    "Select a package to check status:",
    { reply_markup: inlineKeyboard(rows) },
  );
});

composer.callbackQuery(/^track:status:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const trackingNumber = ctx.match[1];
  const req = await getTrackingRequest(trackingNumber);
  if (!req) {
    await ctx.editMessageText("Package not found.", {
      reply_markup: inlineKeyboard([
        [inlineButton("⬅️ Back to menu", "menu:main")],
      ]),
    });
    return;
  }

  try {
    const status = await fetchTrackingStatus(trackingNumber, req.courier);
    await updateTrackingStatus(trackingNumber, status);
    await ctx.editMessageText(
      formatStatus(trackingNumber, req.courier, status),
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Refresh", `track:refresh:${trackingNumber}`)],
          [inlineButton("My packages", "track:list")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      },
    );
  } catch {
    const cached = await getLatestStatus(trackingNumber);
    if (cached) {
      await ctx.editMessageText(
        formatStatus(trackingNumber, req.courier, cached) + "\n\n(Last known status)",
        {
          reply_markup: inlineKeyboard([
            [inlineButton("Try again", `track:refresh:${trackingNumber}`)],
            [inlineButton("My packages", "track:list")],
            [inlineButton("⬅️ Back to menu", "menu:main")],
          ]),
        },
      );
    } else {
      await ctx.editMessageText(
        `📦 ${trackingNumber}\n\nCouldn't fetch status right now. Try again later.`,
        {
          reply_markup: inlineKeyboard([
            [inlineButton("Try again", `track:refresh:${trackingNumber}`)],
            [inlineButton("⬅️ Back to menu", "menu:main")],
          ]),
        },
      );
    }
  }
});

composer.callbackQuery(/^track:refresh:(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const trackingNumber = ctx.match[1];
  const req = await getTrackingRequest(trackingNumber);
  if (!req) {
    await ctx.editMessageText("Package not found.", {
      reply_markup: inlineKeyboard([
        [inlineButton("⬅️ Back to menu", "menu:main")],
      ]),
    });
    return;
  }

  try {
    const status = await fetchTrackingStatus(trackingNumber, req.courier);
    await updateTrackingStatus(trackingNumber, status);
    await ctx.editMessageText(
      formatStatus(trackingNumber, req.courier, status),
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Refresh", `track:refresh:${trackingNumber}`)],
          [inlineButton("My packages", "track:list")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      },
    );
  } catch {
    const cached = await getLatestStatus(trackingNumber);
    if (cached) {
      await ctx.editMessageText(
        formatStatus(trackingNumber, req.courier, cached) + "\n\n(Couldn't refresh)",
        {
          reply_markup: inlineKeyboard([
            [inlineButton("Try again", `track:refresh:${trackingNumber}`)],
            [inlineButton("⬅️ Back to menu", "menu:main")],
          ]),
        },
      );
    } else {
      await ctx.editMessageText(
        `📦 ${trackingNumber}\n\nCouldn't fetch status. Try again later.`,
        {
          reply_markup: inlineKeyboard([
            [inlineButton("Try again", `track:refresh:${trackingNumber}`)],
            [inlineButton("⬅️ Back to menu", "menu:main")],
          ]),
        },
      );
    }
  }
});

composer.command("check", async (ctx) => {
  if (!ctx.from) return;
  const numbers = await getUserTrackingNumbers(ctx.from.id);
  if (numbers.length === 0) {
    await ctx.reply(
      "No packages to check.\n\nTap 📦 Track a package to add one.",
      {
        reply_markup: inlineKeyboard([
          [inlineButton("Track new package", "track:new")],
          [inlineButton("⬅️ Back to menu", "menu:main")],
        ]),
      },
    );
    return;
  }

  const rows: ReturnType<typeof inlineButton>[][] = numbers.map((num) => [
    inlineButton(num, `track:status:${num}`),
  ]);
  rows.push([inlineButton("⬅️ Back to menu", "menu:main")]);

  await ctx.reply(
    "Select a package to check status:",
    { reply_markup: inlineKeyboard(rows) },
  );
});

export default composer;