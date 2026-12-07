import { AsyncLocalStorage } from "node:async_hooks";
import { Buffer } from "node:buffer";
import type { Context } from "@deepseek-ai/cordis";
import { admitEncodedImages, AttachmentId, AttachmentStore, ImageVariantId, isImageAdmissionError } from "@deepseek-ai/dsh-attachment";
import type {
  ImageAttachmentRef,
  ImageRequestTarget,
  RequestImageAttachment,
  SaveImageAttachment,
  StoredImageAttachment,
} from "@deepseek-ai/dsh-attachment";
import type { DeepSeekStorage } from "./Storage.ts";
import { DeepSeekImageAdmissionError, deepSeekImageMediaTypes } from "./Types.ts";
import type { DeepSeekImageInput, DeepSeekImagesBinding } from "./Types.ts";

const inputLimits = {
  maxImageBytes: 1_125_000,
  maxImagesPerMessage: 8,
  maxMessageImageBytes: 1_125_000,
  maxImagePixels: 16_777_216,
  maxImageDimension: 4096,
  mediaTypes: deepSeekImageMediaTypes,
};
const maxHostImageCount = 600;
const preparationConcurrency = 4;
const jpeg = "image/jpeg";
const sha256 = async (data: Uint8Array<ArrayBuffer>) =>
  Buffer.from(await crypto.subtle.digest("SHA-256", data)).toString("hex");
const stream = (data: Uint8Array) => new Blob([Uint8Array.from(data)]).stream();
const imageInputMessage = "The image could not be admitted. Check its format and size.";
const imageServiceMessage = "The image could not be prepared. Try again.";

const invalidImage = (message = imageInputMessage) =>
  new DeepSeekImageAdmissionError("invalid_image", message);

const imageServiceError = (error: unknown) => {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  if (code === 9412 || code === 9413 || code === 9520 ||
      (error instanceof Error && /\b(?:9412|9413|9520)\b/u.test(error.message))) {
    return invalidImage();
  }
  return new DeepSeekImageAdmissionError("image_preparation_failed", imageServiceMessage);
};

const dimensions = ({ width, height }: { readonly width?: number; readonly height?: number }) => {
  if (width === undefined || height === undefined || !Number.isSafeInteger(width) ||
      !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw invalidImage();
  }
  return { width, height };
};

export class DurableImages extends AttachmentStore {
  readonly imageLimits: typeof inputLimits;

  private readonly storage: Omit<DeepSeekStorage, "setAlarm">;
  private readonly session: string;
  private readonly images: DeepSeekImagesBinding;
  private readonly admission = new AsyncLocalStorage<AbortSignal>();
  private preparing = Promise.resolve();

  constructor(
    context: Context,
    storage: Omit<DeepSeekStorage, "setAlarm">,
    session: string,
    images: DeepSeekImagesBinding,
    maxInputImages = inputLimits.maxImagesPerMessage,
    maxRetainedImages = maxHostImageCount,
  ) {
    super(context);
    if (!Number.isSafeInteger(maxInputImages) || maxInputImages < 1 || maxInputImages > maxHostImageCount) {
      throw new RangeError(`maxInputImages must be between 1 and ${maxHostImageCount}.`);
    }
    this.imageLimits = {
      ...inputLimits,
      maxImagesPerMessage: Math.min(maxInputImages, maxRetainedImages),
    };
    this.storage = storage;
    this.session = session;
    this.images = images;
  }

  async admit(inputs: ReadonlyArray<DeepSeekImageInput>, signal: AbortSignal) {
    if (inputs.length > this.imageLimits.maxImagesPerMessage ||
        inputs.reduce((bytes, part) => bytes + part.data.length, 0) > 4 * Math.ceil(inputLimits.maxMessageImageBytes / 3)) {
      throw invalidImage("The image batch exceeds the DeepSeek input limit.");
    }
    // Parked tool callbacks can return together. Keep the Images binding and
    // decoded batches bounded across the whole session.
    const ready = this.preparing.then(async () => {
      signal.throwIfAborted();
      try {
        const encoded = inputs.map(({ media_type, data }) => ({ mediaType: media_type, data }));
        const refs = await this.admission.run(signal, () => admitEncodedImages(this, encoded));
        return refs.map((attachment) => ({ type: "image" as const, attachment }));
      } catch (error) {
        signal.throwIfAborted();
        if (isImageAdmissionError(error)) throw invalidImage();
        throw error;
      }
    });
    this.preparing = ready.then(() => {}, () => {});
    return ready;
  }

  private key(id: ImageAttachmentRef["attachmentId"]) {
    return `dsh-image:${JSON.stringify([this.session, id])}`;
  }

  private async normalize(data: Uint8Array, width: number, height: number) {
    try {
      const output = await this.images.input(stream(data)).transform({
        width,
        height,
        fit: "scale-down",
        background: "#ffffff",
      }).output({ format: jpeg, anim: false });
      const response = output.response();
      if (response.ok && response.headers.get("content-type") === jpeg) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        const info = await this.images.info(stream(bytes));
        if (info.format === jpeg && bytes.length <= inputLimits.maxImageBytes) {
          return { bytes, ...dimensions(info) };
        }
      }
    } catch (error) {
      throw imageServiceError(error);
    }
    throw new DeepSeekImageAdmissionError("image_preparation_failed", imageServiceMessage);
  }

  private async prepare(input: SaveImageAttachment, signal?: AbortSignal): Promise<StoredImageAttachment> {
    const info = await this.images.info(stream(input.data)).catch((error: unknown) => {
      throw imageServiceError(error);
    });
    const { width, height } = dimensions(info);
    if (info.format !== input.mediaType || width > inputLimits.maxImageDimension ||
        height > inputLimits.maxImageDimension || width * height > inputLimits.maxImagePixels) {
      throw invalidImage();
    }
    signal?.throwIfAborted();
    const normalized = await this.normalize(input.data, Math.min(width, 1024), Math.min(height, 1024));
    return {
      ref: {
        attachmentId: AttachmentId(await sha256(normalized.bytes)),
        mediaType: jpeg,
        bytes: normalized.bytes.length,
        width: normalized.width,
        height: normalized.height,
      },
      data: normalized.bytes,
    };
  }

  override async validateImage(input: SaveImageAttachment) {
    this.validateImageBatch([input]);
    await this.prepare(input);
  }

  override async saveImage(input: SaveImageAttachment) {
    this.validateImageBatch([input]);
    const entry = await this.prepare(input);
    this.storage.kv.put(this.key(entry.ref.attachmentId), entry);
    return entry.ref;
  }

  override async saveImages(inputs: readonly SaveImageAttachment[]) {
    this.validateImageBatch(inputs);
    const signal = this.admission.getStore();
    const entries: StoredImageAttachment[] = [];
    let preparedBytes = 0;
    for (let offset = 0; offset < inputs.length; offset += preparationConcurrency) {
      signal?.throwIfAborted();
      const prepared = await Promise.allSettled(
        inputs.slice(offset, offset + preparationConcurrency).map((input) => this.prepare(input, signal)),
      );
      signal?.throwIfAborted();
      for (const result of prepared) {
        if (result.status === "rejected") throw result.reason;
        preparedBytes += result.value.data.length;
        if (preparedBytes > this.imageLimits.maxMessageImageBytes) {
          throw invalidImage("The prepared images exceed the DeepSeek input limit.");
        }
        entries.push(result.value);
      }
    }
    this.storage.transactionSync(() => {
      for (const entry of entries) {
        this.storage.kv.put(this.key(entry.ref.attachmentId), entry);
      }
    });
    return entries.map(({ ref }) => ref);
  }

  override async readImage(ref: ImageAttachmentRef, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const entry = this.storage.kv.get<StoredImageAttachment>(this.key(ref.attachmentId));
    if (entry === undefined || entry.ref.mediaType !== ref.mediaType || entry.data.length !== ref.bytes ||
        entry.ref.width !== ref.width || entry.ref.height !== ref.height ||
        await sha256(Uint8Array.from(entry.data)) !== ref.attachmentId) {
      throw new Error("The stored DeepSeek image does not match its reference.");
    }
    signal?.throwIfAborted();
    return entry;
  }

  override async readImageRequest(
    ref: ImageAttachmentRef,
    target: ImageRequestTarget,
    signal?: AbortSignal,
  ): Promise<RequestImageAttachment> {
    const { data } = await this.readImage(ref, signal);
    const image = target.width < ref.width || target.height < ref.height
      ? await this.normalize(data, target.width, target.height)
      : { bytes: Uint8Array.from(data), width: ref.width, height: ref.height };
    signal?.throwIfAborted();
    if (image.bytes.length > target.maxBytes) {
      throw new RangeError("The DeepSeek image is larger than this model accepts.");
    }
    return {
      variantId: ImageVariantId(await sha256(image.bytes)),
      attachment: ref,
      data: image.bytes,
      width: image.width,
      height: image.height,
      bytes: image.bytes.length,
      mediaType: jpeg,
      depth: "uchar",
      space: "srgb",
      hasAlpha: false,
    };
  }
}
