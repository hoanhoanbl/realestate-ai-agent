"use client";

import { useState } from "react";
import PanoramaRoomsEditor, { cleanRooms, isHttpUrl, validateRooms } from "@/components/PanoramaRoomsEditor";
import {
  EMPTY_EXTRA,
  extraFromProperty,
  extraToInput,
  PropertyAmenityFields,
  PropertyDetailFields,
  PropertyImageFields,
  type ExtraForm,
} from "@/components/PropertyExtraFields";
import PropertyImage from "@/components/PropertyImage";
import { Icon, Modal, MODAL_INPUT, ModalField, ModalForm, type IconName } from "@/components/ui";
import { createProperty, updateProperty, type PanoramaRoom, type Property, type PropertyInput } from "@/lib/api";
import { formatBillion, TYPE_LABELS } from "@/lib/property";

interface FormState {
  name: string;
  address: string;
  price: string;
  area: string;
  type: string;
  imageUrl: string;
  description: string;
  panoramas: PanoramaRoom[];
  // Thông tin chi tiết, ảnh thêm, tiện ích, nội thất, dịch vụ xung quanh (FE-31)
  extra: ExtraForm;
}

const EMPTY: FormState = {
  name: "",
  address: "",
  price: "",
  area: "",
  type: "APARTMENT",
  imageUrl: "",
  description: "",
  panoramas: [],
  extra: EMPTY_EXTRA,
};

function toForm(p: Property): FormState {
  return {
    name: p.name,
    address: p.address,
    price: String(Number(p.price)),
    area: String(Number(p.area)),
    type: p.type,
    imageUrl: p.imageUrl ?? "",
    description: p.description ?? "",
    panoramas: p.panoramas ?? [],
    extra: extraFromProperty(p),
  };
}

const STEPS: { title: string; hint: string; icon: IconName }[] = [
  { title: "Thông tin chính", hint: "Tên, giá, diện tích", icon: "home" },
  { title: "Chi tiết", hint: "Phòng, hướng, pháp lý", icon: "area" },
  { title: "Tiện ích", hint: "Nội thất, xung quanh", icon: "bed" },
  { title: "Hình ảnh", hint: "Ảnh thêm, phòng 360°", icon: "image" },
];
const SECTION_STEP = { details: 1, amenities: 2, images: 3 } as const;

// Lỗi đầu tiên và bước chứa ô đó, để đưa người dùng tới đúng chỗ
function validate(f: FormState): { step: number; message: string } | null {
  const main = (message: string) => ({ step: 0, message });
  if (!f.name.trim()) return main("Nhập tên căn nhà.");
  if (!f.address.trim()) return main("Nhập địa chỉ.");
  const price = Number(f.price);
  if (!Number.isInteger(price) || price < 1) return main("Giá phải là số nguyên dương (VND).");
  if (!(Number(f.area) > 0)) return main("Diện tích phải lớn hơn 0.");
  if (f.imageUrl.trim() && !isHttpUrl(f.imageUrl.trim())) return main("Link ảnh phải bắt đầu bằng http:// hoặc https://");
  const rooms = validateRooms(f.panoramas);
  if (rooms) return { step: 3, message: rooms };
  const extra = extraToInput(f.extra);
  if (extra.error) return { step: SECTION_STEP[extra.section ?? "details"], message: extra.error };
  return null;
}

// Popup thêm hoặc sửa căn nhà. target: null = đóng, "new" = thêm mới, còn lại là căn đang sửa
export default function PropertyFormModal({ target, onClose, onSaved }: { target: Property | "new" | null; onClose: () => void; onSaved: () => void }) {
  // Giữ căn vừa mở để tiêu đề không đổi trong lúc popup đang đóng
  const [last, setLast] = useState(target);
  if (target !== null && target !== last) setLast(target);
  const property = last === "new" ? null : last;
  return (
    <Modal
      open={target !== null}
      onClose={onClose}
      width={1040}
      icon={property ? "pencil" : "home"}
      title={property ? `Sửa căn #${property.id}` : "Thêm căn nhà"}
      description={property ? property.name : "Chỉ bước 1 là bắt buộc, các bước sau bổ sung lúc nào cũng được."}
    >
      <PropertyForm property={property} onClose={onClose} onSaved={onSaved} />
    </Modal>
  );
}

function PropertyForm({ property, onClose, onSaved }: { property: Property | null; onClose: () => void; onSaved: () => void }) {
  const [initial] = useState<FormState>(() => (property ? toForm(property) : EMPTY));
  const [form, setForm] = useState<FormState>(initial);
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const text = (key: "name" | "address" | "price" | "area" | "type" | "imageUrl" | "description") => ({
    id: `p-${key}`,
    className: MODAL_INPUT,
    value: form[key],
    onChange: (e: { target: { value: string } }) => set(key, e.target.value),
  });

  async function save() {
    const problem = validate(form);
    if (problem) {
      setStep(problem.step);
      setError(problem.message);
      return;
    }
    const body: PropertyInput = {
      name: form.name.trim(),
      address: form.address.trim(),
      price: Number(form.price),
      area: Number(form.area),
      type: form.type,
      // Gửi chuỗi rỗng để xoá ảnh/mô tả cũ
      imageUrl: form.imageUrl.trim(),
      description: form.description.trim(),
      // Mảng rỗng = xoá hết phòng 360°
      panoramas: cleanRooms(form.panoramas),
      ...extraToInput(form.extra).input,
    };
    setSaving(true);
    setError(null);
    try {
      if (property) await updateProperty(property.id, body);
      else await createProperty(body);
      onSaved();
      onClose();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Lưu thất bại.");
      setSaving(false);
    }
  }

  const price = Number(form.price);
  const image = isHttpUrl(form.imageUrl.trim()) ? form.imageUrl.trim() : null;

  return (
    <ModalForm
      noValidate
      onSubmit={() => void save()}
      submitLabel={property ? "Lưu thay đổi" : "Lưu căn nhà"}
      busy={saving}
      dirty={form !== initial}
      error={error}
      status={`Bước ${step + 1} trên ${STEPS.length}`}
      extra={
        <>
          <button type="button" disabled={step === 0} onClick={() => setStep(step - 1)} className="adm-modal-btn">
            Quay lại
          </button>
          <button type="button" disabled={step === STEPS.length - 1} onClick={() => setStep(step + 1)} className="adm-modal-btn">
            Tiếp theo
          </button>
        </>
      }
      bodyClassName="grid content-start md:min-h-[30rem] md:grid-cols-[14.5rem_minmax(0,1fr)] md:content-stretch"
    >
      <nav aria-label="Các bước" className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50 p-2 md:flex-col md:overflow-visible md:border-b-0 md:border-r md:p-3">
        {STEPS.map((s, i) => (
          <button
            key={s.title}
            type="button"
            aria-current={i === step ? "step" : undefined}
            onClick={() => setStep(i)}
            className={`flex min-h-11 shrink-0 items-center gap-3 rounded-xl p-2.5 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-amber-500 ${i === step ? "bg-white shadow-card" : "hover:bg-slate-100"}`}
          >
            <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-[10px] transition ${i === step ? "bg-[#1d4ed8] text-white" : "bg-slate-200 text-slate-600"}`}>
              <Icon name={s.icon} className="h-[17px] w-[17px]" />
            </span>
            <span className="min-w-0">
              <span className="block whitespace-nowrap text-[13px] font-semibold text-slate-900">{s.title}</span>
              <span className="hidden text-xs text-slate-500 md:block">{s.hint}</span>
            </span>
          </button>
        ))}
      </nav>

      <div key={step} className="animate-fade-up min-w-0 p-4 sm:p-5">
        {step === 0 && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-4">
                <ModalField id="p-name" label="Tên căn nhà" required icon="home">
                  <input {...text("name")} placeholder="Căn hộ Masteri Thảo Điền 3PN" />
                </ModalField>
                <ModalField id="p-address" label="Địa chỉ" required icon="pin">
                  <input {...text("address")} placeholder="159 Xa Lộ Hà Nội, Quận 2, TP.HCM" />
                </ModalField>
              </div>
              <div className="relative min-h-40 overflow-hidden rounded-2xl">
                <PropertyImage property={{ name: form.name || "Xem trước", type: form.type, imageUrl: image }} showType={false} priority className="!absolute inset-0 h-full w-full" />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#050c1c]/85 to-transparent px-3.5 pb-2.5 pt-8 text-white">
                  <p className="truncate font-bold">{form.name || "Tên căn nhà"}</p>
                  <p className="text-[13px]">
                    {price > 0 ? formatBillion(price) : "Giá"} · {Number(form.area) > 0 ? `${form.area} m²` : "Diện tích"}
                  </p>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
              <ModalField id="p-type" label="Loại" required className="col-span-2 sm:col-span-1">
                <select {...text("type")}>
                  {Object.entries(TYPE_LABELS).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </ModalField>
              <ModalField id="p-price" label="Giá (VND)" required hint={price > 0 ? `= ${formatBillion(price)}` : undefined}>
                <input {...text("price")} type="number" min={1} inputMode="numeric" placeholder="5200000000" />
              </ModalField>
              <ModalField id="p-area" label="Diện tích (m²)" required>
                <input {...text("area")} type="number" min={1} step="0.1" inputMode="decimal" placeholder="90" />
              </ModalField>
            </div>
            <ModalField id="p-imageUrl" label="Link ảnh đại diện" icon="link" hint="Để trống thì trang khách hiện hình minh hoạ theo loại nhà.">
              <input {...text("imageUrl")} type="url" placeholder="https://..." />
            </ModalField>
            <ModalField id="p-description" label="Mô tả" hint="Hiện ở trang chi tiết căn nhà, xuống dòng được giữ nguyên.">
              <textarea {...text("description")} rows={3} maxLength={5000} placeholder="Bố trí từng phòng, hiện trạng và nội thất, điểm nổi bật quanh nhà" />
            </ModalField>
          </div>
        )}
        {step === 1 && <PropertyDetailFields value={form.extra} onChange={(extra) => set("extra", extra)} />}
        {step === 2 && <PropertyAmenityFields value={form.extra} onChange={(extra) => set("extra", extra)} />}
        {step === 3 && (
          <div className="space-y-5">
            <PropertyImageFields value={form.extra} onChange={(extra) => set("extra", extra)} />
            <PanoramaRoomsEditor value={form.panoramas} onChange={(panoramas) => set("panoramas", panoramas)} />
          </div>
        )}
      </div>
    </ModalForm>
  );
}
