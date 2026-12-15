import { Check, Plus, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PhotoExtractedItem } from '../../shared/types.ts';

interface PhotoReviewSheetProps {
  open: boolean;
  imageUrl: string | null;
  note: string;
  initialItems?: PhotoExtractedItem[] | null;
  onClose: () => void;
  onConfirmItems: (names: string[]) => void;
}

export function PhotoReviewSheet({
  open,
  imageUrl,
  note,
  initialItems,
  onClose,
  onConfirmItems,
}: PhotoReviewSheetProps) {
  const [items, setItems] = useState<PhotoExtractedItem[]>(() =>
    Array.isArray(initialItems) ? initialItems : []
  );
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    setItems(Array.isArray(initialItems) ? initialItems : []);
  }, [initialItems]);

  if (!open) return null;

  const safeItems = Array.isArray(items) ? items : [];

  const updateItem = (id: string, patch: Partial<PhotoExtractedItem>) => {
    setItems((prev) =>
      (Array.isArray(prev) ? prev : []).map((it) => (it.id === id ? { ...it, ...patch } : it))
    );
  };

  const removeItem = (id: string) => {
    setItems((prev) => (Array.isArray(prev) ? prev : []).filter((it) => it.id !== id));
  };

  const addBlankRow = () => {
    setItems((prev) => [
      ...(Array.isArray(prev) ? prev : []),
      {
        id: `manual_${Date.now()}`,
        name: '',
        category: 'food',
        strengthOrAmount: '',
        needsReview: false,
        reviewReason: '',
        confirmed: true,
      },
    ]);
  };

  const validNames = safeItems
    .map((it) => {
      const name = typeof it?.name === 'string' ? it.name.trim() : '';
      const strength = typeof it?.strengthOrAmount === 'string' ? it.strengthOrAmount.trim() : '';
      return strength ? `${name} ${strength}`.trim() : name;
    })
    .filter(Boolean);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="photo-review-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="photo-review-title" className="text-lg font-semibold text-slate-900">
              Review items from your photo
            </h2>
            <p className="text-sm text-slate-600">
              Fix any misread text before checking. Your photo is not saved.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close photo review"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid flex-1 gap-6 overflow-y-auto p-6 lg:grid-cols-2">
          {/* Left: zoomable source photo */}
          <div className="flex flex-col">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium text-slate-700">Uploaded photo</span>
              {imageUrl && (
                <button
                  type="button"
                  onClick={() => setZoomed((z) => !z)}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0F766E] hover:underline"
                >
                  {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
                  <span>{zoomed ? 'Zoom out' : 'Zoom in'}</span>
                </button>
              )}
            </div>
            <div className="flex min-h-[260px] flex-1 items-center justify-center overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3">
              {imageUrl ? (
                <img
                  src={imageUrl}
                  alt="Uploaded label or food photo for verification"
                  className={`rounded-md object-contain transition-transform ${
                    zoomed ? 'scale-150 origin-top-left' : 'max-h-[400px] w-auto'
                  }`}
                />
              ) : (
                <p className="text-sm text-slate-500">No photo preview available.</p>
              )}
            </div>
          </div>

          {/* Right: directly editable rows with Looks right beside each item */}
          <div className="flex flex-col">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium text-slate-700">Detected items</span>
              <button
                type="button"
                onClick={addBlankRow}
                className="inline-flex items-center gap-1 text-sm font-medium text-[#0F766E] hover:underline"
              >
                <Plus className="h-4 w-4" />
                <span>Add item</span>
              </button>
            </div>

            {note && <p className="mb-3 text-sm text-slate-600">{note}</p>}

            {safeItems.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                No readable items found. Add an item above or close and type it into the checker.
              </div>
            ) : (
              <div className="space-y-3">
                {safeItems.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-lg border p-3.5 ${
                      item.needsReview && !item.confirmed
                        ? 'border-amber-300 bg-[#FFFBEB]'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    {item.needsReview && !item.confirmed && (
                      <p className="mb-2 text-xs font-medium text-[#B45309]">
                        Check this item: {item.reviewReason || 'Text was partly unclear.'}
                      </p>
                    )}

                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="block">
                        <span className="text-xs text-slate-600">Name</span>
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) =>
                            updateItem(item.id, { name: e.target.value, confirmed: false })
                          }
                          placeholder="Medicine or food name"
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                        />
                      </label>
                      <label className="block">
                        <span className="text-xs text-slate-600">Strength or amount</span>
                        <input
                          type="text"
                          value={item.strengthOrAmount}
                          onChange={(e) =>
                            updateItem(item.id, {
                              strengthOrAmount: e.target.value,
                              confirmed: false,
                            })
                          }
                          placeholder="Optional (e.g., 200 mg)"
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none"
                        />
                      </label>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          updateItem(item.id, {
                            confirmed: !item.confirmed,
                            needsReview: false,
                          })
                        }
                        className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                          item.confirmed
                            ? 'border-emerald-300 bg-[#F0FDF4] text-[#15803D]'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{item.confirmed ? 'Confirmed' : 'Looks right'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-md px-2.5 py-1.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={validNames.length === 0}
            onClick={() => onConfirmItems(validNames)}
            className="min-h-[44px] rounded-lg bg-[#0F766E] px-5 py-2 text-sm font-medium text-white hover:bg-[#0D5F59] disabled:opacity-50 whitespace-nowrap"
          >
            Check interactions
          </button>
        </div>
      </div>
    </div>
  );
}
