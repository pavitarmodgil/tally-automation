import { useState } from "react";
import { bpToPercent, parseRupees, percentToBp, toDecimalString, unitNames } from "@tally/core";
import { Button, Field, Sheet, useToast } from "../../components/ui.tsx";
import { patch, post } from "../../lib/api.ts";
import { Link } from "../../lib/router.tsx";
import { Loaded, PageHeader, errorText, rupees, useAdmin, useLoad } from "../lib.tsx";
import { CsvImport } from "./Customers.tsx";

export interface Item {
  id: string;
  tallyName: string;
  displayName: string;
  categoryId?: string;
  aliases: string[];
  hsn: string;
  gstRateBp: number;
  unit: string;
  packSize?: number;
  packLabel?: string;
  unitName?: string;
  moq: number;
  step: number;
  maxQty?: number;
  basePricePaise: number;
  active: boolean;
  outOfStock: boolean;
  sortOrder: number;
}
interface Category {
  id: string;
  name: string;
  sortOrder: number;
}

export function CatalogPage() {
  const { me, can } = useAdmin();
  const toast = useToast();
  const items = useLoad<{ items: Item[] }>("/api/admin/items");
  const cats = useLoad<{ categories: Category[] }>("/api/admin/categories");
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [newCat, setNewCat] = useState("");
  const manage = can("catalog.manage");
  const toggle = async (item: Item, field: "active" | "outOfStock") => {
    try {
      await patch(`/api/admin/items/${item.id}`, { [field]: !item[field] });
      items.reload();
    } catch (e) {
      toast(errorText(e), "bad");
    }
  };
  const catName = new Map((cats.data?.categories ?? []).map((c) => [c.id, c.name]));
  return (
    <>
      <PageHeader title="Catalog">
        {manage ? (
          <>
            <Button variant="primary" onClick={() => setEditing("new")}>
              Add item
            </Button>
            <a className="btn" href="/api/admin/items/export.csv">
              Export CSV
            </a>
            <Button onClick={() => setImporting(true)}>Import CSV</Button>
            {me.accountingMode === "tally" ? (
              <Link className="btn" to="/admin/import">
                Import from Tally
              </Link>
            ) : null}
          </>
        ) : null}
      </PageHeader>
      <Loaded state={items}>
        {(d) => (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Tally stock name / unit</th>
                  <th>Category</th>
                  <th className="num">GST</th>
                  <th className="num">Base price</th>
                  <th>Rules</th>
                  <th>Active</th>
                  <th>In stock</th>
                </tr>
              </thead>
              <tbody>
                {d.items.map((i) => (
                  <tr key={i.id}>
                    <td>
                      {manage ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setEditing(i)}
                        >
                          {i.displayName}
                        </button>
                      ) : (
                        i.displayName
                      )}
                      {i.aliases.length ? (
                        <div className="muted small">aka {i.aliases.join(", ")}</div>
                      ) : null}
                    </td>
                    <td className="mono small">
                      {i.tallyName} · {i.unit}
                    </td>
                    <td className="small">{i.categoryId ? catName.get(i.categoryId) : "—"}</td>
                    <td className="num">{bpToPercent(i.gstRateBp)}%</td>
                    <td className="num money">{rupees(i.basePricePaise)}</td>
                    <td className="small muted">
                      {[
                        i.moq > 1 ? `min ${i.moq}` : "",
                        i.step > 1 ? `×${i.step}` : "",
                        i.maxQty ? `max ${i.maxQty}` : "",
                        i.packSize ? `${i.packLabel ?? "pack"} ${i.packSize}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ") || "—"}
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`${i.displayName} active`}
                        checked={i.active}
                        disabled={!manage}
                        onChange={() => void toggle(i, "active")}
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`${i.displayName} in stock`}
                        checked={!i.outOfStock}
                        disabled={!manage}
                        onChange={() => void toggle(i, "outOfStock")}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Loaded>
      <section className="card stack" style={{ marginTop: 16 }}>
        <h2>Categories</h2>
        <p className="small muted">
          {(cats.data?.categories ?? []).map((c) => c.name).join(" · ") || "None yet."}
        </p>
        {manage ? (
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void post("/api/admin/categories", {
                name: newCat,
                sortOrder: cats.data?.categories.length ?? 0,
              })
                .then(() => {
                  setNewCat("");
                  cats.reload();
                })
                .catch((err: unknown) => toast(errorText(err), "bad"));
            }}
          >
            <label htmlFor="new-cat" className="sr-only">
              New category
            </label>
            <input
              id="new-cat"
              className="input"
              style={{ maxWidth: 240 }}
              value={newCat}
              onChange={(e) => setNewCat(e.target.value)}
              placeholder="New category"
              required
            />
            <Button type="submit">Add</Button>
          </form>
        ) : null}
      </section>
      {editing ? (
        <ItemForm
          item={editing === "new" ? null : editing}
          categories={cats.data?.categories ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            items.reload();
          }}
        />
      ) : null}
      {importing ? (
        <CsvImport
          title="Import items"
          endpoint="/api/admin/items/import"
          help="Columns: tallyName, displayName, category, aliases (;), hsn, gstRate (%), unit, packSize, packLabel, unitName, moq, step, maxQty, basePrice (₹). Export first for a template."
          onClose={() => {
            setImporting(false);
            items.reload();
          }}
        />
      ) : null}
    </>
  );
}

function ItemForm({
  item,
  categories,
  onClose,
  onSaved,
}: {
  item: Item | null;
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = useState({
    tallyName: item?.tallyName ?? "",
    displayName: item?.displayName ?? "",
    categoryId: item?.categoryId ?? "",
    aliases: item?.aliases.join(", ") ?? "",
    hsn: item?.hsn ?? "",
    gst: item ? bpToPercent(item.gstRateBp) : "5",
    unit: item?.unit ?? "pcs",
    packSize: item?.packSize ? String(item.packSize) : "",
    packLabel: item?.packLabel ?? "",
    unitName: item?.unitName ?? "",
    moq: String(item?.moq ?? 1),
    step: String(item?.step ?? 1),
    maxQty: item?.maxQty ? String(item.maxQty) : "",
    price: item ? toDecimalString(item.basePricePaise) : "",
  });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const save = async () => {
    try {
      const body = {
        tallyName: f.tallyName,
        displayName: f.displayName,
        categoryId: f.categoryId || null,
        aliases: f.aliases
          .split(",")
          .map((a) => a.trim())
          .filter(Boolean),
        hsn: f.hsn,
        gstRateBp: percentToBp(f.gst),
        unit: f.unit,
        packSize: f.packSize ? Number(f.packSize) : null,
        packLabel: f.packLabel || null,
        unitName: f.unitName || null,
        moq: Number(f.moq),
        step: Number(f.step),
        maxQty: f.maxQty ? Number(f.maxQty) : null,
        basePricePaise: parseRupees(f.price),
      };
      if (item) await patch(`/api/admin/items/${item.id}`, body);
      else await post("/api/admin/items", body);
      onSaved();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Sheet title={item ? `Edit ${item.displayName}` : "Add item"} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="form-grid">
          <Field id="if-tally" label="Tally stock name (exact)">
            <input
              id="if-tally"
              className="input"
              value={f.tallyName}
              onChange={set("tallyName")}
              required
            />
          </Field>
          <Field id="if-name" label="Name customers see">
            <input
              id="if-name"
              className="input"
              value={f.displayName}
              onChange={set("displayName")}
              required
            />
          </Field>
          <Field id="if-cat" label="Category">
            <select
              id="if-cat"
              className="select"
              value={f.categoryId}
              onChange={set("categoryId")}
            >
              <option value="">—</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field
            id="if-aliases"
            label="Other names (for WhatsApp text orders)"
            help="Comma separated, e.g. kulfi, punjabi kulfi"
          >
            <input id="if-aliases" className="input" value={f.aliases} onChange={set("aliases")} />
          </Field>
          <Field id="if-hsn" label="HSN">
            <input
              id="if-hsn"
              className="input"
              inputMode="numeric"
              value={f.hsn}
              onChange={set("hsn")}
              required
            />
          </Field>
          <Field id="if-gst" label="GST %">
            <input
              id="if-gst"
              className="input"
              inputMode="decimal"
              value={f.gst}
              onChange={set("gst")}
              required
            />
          </Field>
          <Field id="if-unit" label="Tally unit (exact)">
            <input id="if-unit" className="input" value={f.unit} onChange={set("unit")} required />
          </Field>
          <Field id="if-price" label="Base price (₹, before GST)">
            <input
              id="if-price"
              className="input"
              inputMode="decimal"
              value={f.price}
              onChange={set("price")}
              required
            />
          </Field>
          <Field id="if-pack" label="Pack size (optional)">
            <input
              id="if-pack"
              className="input"
              inputMode="numeric"
              value={f.packSize}
              onChange={set("packSize")}
            />
          </Field>
          <Field id="if-packlabel" label="Pack name (peti, box…)">
            <input
              id="if-packlabel"
              className="input"
              value={f.packLabel}
              onChange={set("packLabel")}
            />
          </Field>
          <Field
            id="if-unitname"
            label="Unit shown to customers"
            help={`Optional. Default: "${unitNames(f.unit || "pcs").one}" for "${f.unit || "pcs"}". Tally always gets its own unit.`}
          >
            <input
              id="if-unitname"
              className="input"
              placeholder={unitNames(f.unit || "pcs").one}
              value={f.unitName}
              onChange={set("unitName")}
            />
          </Field>
          <Field id="if-moq" label="Minimum quantity">
            <input
              id="if-moq"
              className="input"
              inputMode="numeric"
              value={f.moq}
              onChange={set("moq")}
            />
          </Field>
          <Field id="if-step" label="Order in multiples of">
            <input
              id="if-step"
              className="input"
              inputMode="numeric"
              value={f.step}
              onChange={set("step")}
            />
          </Field>
          <Field id="if-max" label="Maximum per order (optional)">
            <input
              id="if-max"
              className="input"
              inputMode="numeric"
              value={f.maxQty}
              onChange={set("maxQty")}
            />
          </Field>
        </div>
        {error ? <p className="notice bad">{error}</p> : null}
        <Button type="submit" variant="primary">
          Save
        </Button>
      </form>
    </Sheet>
  );
}
