"use client";
import { useRef, useState, type FormEvent } from "react";
import { Camera } from "lucide-react";
import { groups, type Food, type Menu } from "../../lib/types";
import { api } from "../ui";

// Resize large camera originals before sending them through the JSON upload endpoint.
async function preparePhoto(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw Error("Choose a JPEG, PNG or WebP photo.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    const scale = Math.min(
      1,
      1400 / Math.max(image.naturalWidth, image.naturalHeight),
    );
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error();
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL("image/webp", 0.92);
    if (!data.startsWith("data:image/") || data.length > 4400000) throw Error();
    return data;
  } catch {
    throw Error(
      "Could not prepare that photo. Try a smaller JPEG, PNG or WebP.",
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function DishEditor({
  dish,
  menu,
  busy,
  run,
}: {
  dish?: Food;
  menu: Menu;
  busy: boolean;
  run: (fn: () => Promise<unknown>, msg?: string) => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [preview, show] = useState(dish?.photo || "");
  const [error, warn] = useState("");
  const [preparing, prepare] = useState(false);
  const path = useRef(dish?.photo || "");
  const { currency, locale, lead } = menu.settings;
  const decimals =
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const scale = 10 ** decimals;
  async function choose(file: File) {
    warn("");
    prepare(true);
    try {
      const data = await preparePhoto(file);
      path.current = "";
      show(data);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      prepare(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || preparing) return;
    if (!preview) {
      warn("Choose a photo for this dish.");
      return;
    }
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) ?? "").trim();
    const name = text("name");
    if (!name) {
      warn("Enter a dish name.");
      return;
    }
    run(async () => {
      if (!path.current)
        path.current = (await api<{ path: string }>("upload", preview)).path;
      const values = {
        name,
        category: Number(text("category")),
        price: Math.round(Number(text("price")) * scale),
        prep: Number(text("prep")),
        active: data.has("active"),
        sort: Number(text("sort")),
        photo: path.current,
        alt: text("alt") || name,
        description: text("description"),
        ingredients: text("ingredients"),
        dietary: text("dietary"),
        allergens: text("allergens"),
        crop: Number(text("crop")),
      };
      if (dish) {
        await api("catalog", { ...values, id: dish.id });
        return "Dish updated.";
      }
      await api("createDish", { ...values, requestId });
      return "Dish added. In Daily menu, select Cooking, enter online parcels and publish your changes.";
    });
  }
  return (
    <form onSubmit={submit} className="stack dish-editor">
      <label className="dish-picture">
        {preview && <img src={preview} alt="Dish preview" />}
        <span>
          <Camera size={19} />
          {preparing
            ? "Preparing photo…"
            : preview
              ? "Replace photo"
              : "Upload photo"}
        </span>
        <small>JPEG, PNG or WebP</small>
        <input
          className="sr-only"
          type="file"
          aria-label="Dish photo"
          accept="image/jpeg,image/png,image/webp"
          disabled={preparing || busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void choose(file);
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <label>
        Dish name
        <input
          name="name"
          required
          maxLength={80}
          defaultValue={dish?.name}
          placeholder="e.g. Mutton Biryani"
        />
      </label>
      <label>
        Category
        <select name="category" defaultValue={dish?.category ?? 1}>
          {groups.slice(1).map((v, i) => (
            <option key={v} value={i + 1}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <div className="dish-numbers">
        <label>
          Price ({currency})
          <input
            type="number"
            inputMode="decimal"
            name="price"
            min={1 / scale}
            max={9999999 / scale}
            step={1 / scale}
            defaultValue={dish ? dish.price / scale : undefined}
            required
          />
        </label>
        <label>
          Prep minutes
          <input
            name="prep"
            type="number"
            inputMode="numeric"
            min={0}
            max={360}
            defaultValue={dish?.prep ?? Math.min(360, lead)}
            required
          />
        </label>
      </div>
      <label>
        Description
        <textarea
          rows={2}
          name="description"
          maxLength={600}
          defaultValue={dish?.description}
        />
      </label>
      <label className="dish-active">
        <input
          type="checkbox"
          name="active"
          defaultChecked={dish?.active ?? true}
        />
        Active in catalog
      </label>
      <details>
        <summary>Food details & display</summary>
        <div className="stack">
          <label>
            Ingredients
            <textarea
              rows={2}
              name="ingredients"
              defaultValue={dish?.ingredients}
              maxLength={600}
            />
          </label>
          <label>
            Dietary information
            <input
              name="dietary"
              defaultValue={dish?.dietary}
              maxLength={600}
            />
          </label>
          <label>
            Allergens
            <input
              name="allergens"
              defaultValue={dish?.allergens}
              maxLength={600}
            />
          </label>
          <label>
            Photo alt text
            <input
              name="alt"
              defaultValue={dish?.alt}
              maxLength={150}
              placeholder="Defaults to dish name"
            />
          </label>
          <label>
            Crop position (0–100)
            <input
              name="crop"
              type="number"
              min={0}
              max={100}
              defaultValue={dish?.crop ?? 50}
              required
            />
          </label>
          <label>
            Display order
            <input
              name="sort"
              type="number"
              min={1}
              max={1000}
              defaultValue={
                dish?.sort ??
                Math.min(
                  1000,
                  Math.max(0, ...menu.foods.map((d) => d.sort)) + 1,
                )
              }
              required
            />
          </label>
        </div>
      </details>
      {!dish && (
        <small>
          Set quantities and pickup times in Daily menu before taking orders.
        </small>
      )}
      <button
        type="submit"
        className="primary"
        disabled={busy || preparing || !!error}
      >
        {busy ? "Saving…" : dish ? "Save dish" : "Add to catalog"}
      </button>
    </form>
  );
}
