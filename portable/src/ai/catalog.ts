/**
 * The offline AI models a library can download to its folder on the stick. Each pack is a set of
 * files from Hugging Face, pinned to one revision so every stick gets the same files.
 */
export type PackKind = 'writer' | 'speech' | 'translate';

export interface ModelPack {
  id: string;
  kind: PackKind;
  label: string;
  description: string;
  repo: string;
  rev: string;
  /** [path in the repo, size in bytes] */
  files: [string, number][];
  /** Translation packs: the target languages they cover. */
  languages?: string[];
  credit: string;
}

export const PACKS: ModelPack[] = [
  {
    id: 'writer-standard',
    kind: 'writer',
    label: 'Writer (standard)',
    description: 'Writes SOPs from notes, narrated recordings and old documents, and drafts quiz questions. Recommended.',
    repo: 'ggml-org/Qwen3-1.7B-GGUF',
    rev: 'daeb8e2d528a760970442092f6bf1e55c3b659eb',
    files: [
      ['Qwen3-1.7B-Q4_K_M.gguf', 1282439264],
    ],
    credit: 'Qwen3 1.7B by Alibaba Cloud (Apache 2.0)',
  },
  {
    id: 'writer-small',
    kind: 'writer',
    label: 'Writer (small and fast)',
    description: 'About three times faster on slow PCs, but its SOPs need more editing.',
    repo: 'ggml-org/Qwen3-0.6B-GGUF',
    rev: 'afe8ad3577aa22500b3cd1c880f153b3b0e1cae8',
    files: [
      ['Qwen3-0.6B-Q4_0.gguf', 428970080],
    ],
    credit: 'Qwen3 0.6B by Alibaba Cloud (Apache 2.0)',
  },
  {
    id: 'writer-large',
    kind: 'writer',
    label: 'Writer (large)',
    description: 'Better SOPs, but only practical on a PC with a graphics card. Very slow on the processor alone.',
    repo: 'ggml-org/Qwen3-4B-GGUF',
    rev: '2f3b082b1356a6123f7ed71e65aea340da25d53c',
    files: [
      ['Qwen3-4B-Q4_K_M.gguf', 2497280640],
    ],
    credit: 'Qwen3 4B by Alibaba Cloud (Apache 2.0)',
  },
  {
    id: 'speech',
    kind: 'speech',
    label: 'Speech to text',
    description: 'Turns what you say while recording into text, so the writer can use your narration. Many languages.',
    repo: 'onnx-community/whisper-base',
    rev: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
    files: [
      ['config.json', 2243],
      ['generation_config.json', 3832],
      ['preprocessor_config.json', 339],
      ['tokenizer.json', 2480466],
      ['tokenizer_config.json', 282682],
      ['onnx/encoder_model_q4.onnx', 18772451],
      ['onnx/decoder_model_merged_q4.onnx', 123602419],
    ],
    credit: 'Whisper base by OpenAI (MIT)',
  },
  {
    id: 'translate-es',
    kind: 'translate',
    label: 'Translation: Spanish',
    description: 'English to Spanish. Fast and accurate for SOP wording.',
    repo: 'Xenova/opus-mt-en-es',
    rev: '4b002a4c7edd54a7ced58877258b87f7efd3f892',
    files: [
      ['source.spm', 801636],
      ['config.json', 1468],
      ['generation_config.json', 293],
      ['tokenizer.json', 6262682],
      ['tokenizer_config.json', 282],
      ['onnx/encoder_model_quantized.onnx', 52899742],
      ['onnx/decoder_model_merged_quantized.onnx', 60212804],
    ],
    languages: ['es'],
    credit: 'Opus-MT by the University of Helsinki (CC BY 4.0)',
  },
  {
    id: 'translate-fr',
    kind: 'translate',
    label: 'Translation: French',
    description: 'English to French. Fast and accurate for SOP wording.',
    repo: 'Xenova/opus-mt-en-fr',
    rev: '28726206f80896b90035bd99cccd5cc1e151f916',
    files: [
      ['source.spm', 778395],
      ['config.json', 1411],
      ['generation_config.json', 293],
      ['tokenizer.json', 5637839],
      ['tokenizer_config.json', 280],
      ['onnx/encoder_model_quantized.onnx', 50090398],
      ['onnx/decoder_model_merged_quantized.onnx', 57381512],
    ],
    languages: ['fr'],
    credit: 'Opus-MT by the University of Helsinki (CC BY 4.0)',
  },
  {
    id: 'translate-de',
    kind: 'translate',
    label: 'Translation: German',
    description: 'English to German. Fast and accurate for SOP wording.',
    repo: 'Xenova/opus-mt-en-de',
    rev: '1ca130c44c4c5441ef16d48aae521a424ab644f7',
    files: [
      ['source.spm', 768489],
      ['config.json', 1411],
      ['generation_config.json', 293],
      ['tokenizer.json', 5498450],
      ['tokenizer_config.json', 280],
      ['onnx/encoder_model_quantized.onnx', 49366942],
      ['onnx/decoder_model_merged_quantized.onnx', 56652404],
    ],
    languages: ['de'],
    credit: 'Opus-MT by the University of Helsinki (CC BY 4.0)',
  },
  {
    id: 'translate-vi',
    kind: 'translate',
    label: 'Translation: Vietnamese',
    description: 'English to Vietnamese. Fast and accurate for SOP wording.',
    repo: 'Xenova/opus-mt-en-vi',
    rev: '30bcd461c0d7338ad106b36314d3eedc2d4e998c',
    files: [
      ['source.spm', 808612],
      ['config.json', 1389],
      ['generation_config.json', 293],
      ['tokenizer.json', 5163544],
      ['tokenizer_config.json', 282],
      ['onnx/encoder_model_quantized.onnx', 47105950],
      ['onnx/decoder_model_merged_quantized.onnx', 54373748],
    ],
    languages: ['vi'],
    credit: 'Opus-MT by the University of Helsinki (CC BY 4.0)',
  },
  {
    id: 'translate-zh',
    kind: 'translate',
    label: 'Translation: Chinese (Simplified)',
    description: 'English to Chinese (Simplified). Fast and accurate for SOP wording.',
    repo: 'Xenova/opus-mt-en-zh',
    rev: '046f55aec303cdee3e0318604406d4df20f1e8ea',
    files: [
      ['source.spm', 806435],
      ['config.json', 1503],
      ['generation_config.json', 293],
      ['tokenizer.json', 6380952],
      ['tokenizer_config.json', 282],
      ['onnx/encoder_model_quantized.onnx', 52899742],
      ['onnx/decoder_model_merged_quantized.onnx', 60212804],
    ],
    languages: ['zh'],
    credit: 'Opus-MT by the University of Helsinki (CC BY 4.0)',
  },
  {
    id: 'translate-ar',
    kind: 'translate',
    label: 'Translation: Arabic',
    description: 'English to Arabic. Fast and accurate for SOP wording.',
    repo: 'Xenova/opus-mt-en-ar',
    rev: '034a684356c19021a187cda4d7f823298b913921',
    files: [
      ['source.spm', 801074],
      ['config.json', 1389],
      ['generation_config.json', 293],
      ['tokenizer.json', 6748848],
      ['tokenizer_config.json', 282],
      ['onnx/encoder_model_quantized.onnx', 51773854],
      ['onnx/decoder_model_merged_quantized.onnx', 59078120],
    ],
    languages: ['ar'],
    credit: 'Opus-MT by the University of Helsinki (CC BY 4.0)',
  },
  {
    id: 'translate-ru',
    kind: 'translate',
    label: 'Translation: Russian',
    description: 'English to Russian. Fast and accurate for SOP wording.',
    repo: 'Xenova/opus-mt-en-ru',
    rev: 'e050376e960175e8ddc5cff85025dc8436cddd68',
    files: [
      ['source.spm', 802781],
      ['config.json', 1376],
      ['generation_config.json', 293],
      ['tokenizer.json', 7205388],
      ['tokenizer_config.json', 280],
      ['onnx/encoder_model_quantized.onnx', 51628446],
      ['onnx/decoder_model_merged_quantized.onnx', 58931576],
    ],
    languages: ['ru'],
    credit: 'Opus-MT by the University of Helsinki (CC BY 4.0)',
  },
  {
    id: 'translate-uk',
    kind: 'translate',
    label: 'Translation: Ukrainian',
    description: 'English to Ukrainian. Fast and accurate for SOP wording.',
    repo: 'Xenova/opus-mt-en-uk',
    rev: 'e6ca587292984b343fd829b6430ed55858496525',
    files: [
      ['source.spm', 808645],
      ['config.json', 1376],
      ['generation_config.json', 293],
      ['tokenizer.json', 6922026],
      ['tokenizer_config.json', 280],
      ['onnx/encoder_model_quantized.onnx', 51151774],
      ['onnx/decoder_model_merged_quantized.onnx', 58451180],
    ],
    languages: ['uk'],
    credit: 'Opus-MT by the University of Helsinki (CC BY 4.0)',
  },
  {
    id: 'translate-hi',
    kind: 'translate',
    label: 'Translation: Hindi',
    description: 'English to Hindi. Fast and accurate for SOP wording.',
    repo: 'Xenova/opus-mt-en-hi',
    rev: '7aad72006a1588a9c3485ed6203aed99eebbc872',
    files: [
      ['source.spm', 812240],
      ['config.json', 1389],
      ['generation_config.json', 293],
      ['tokenizer.json', 6679560],
      ['tokenizer_config.json', 282],
      ['onnx/encoder_model_quantized.onnx', 51337630],
      ['onnx/decoder_model_merged_quantized.onnx', 58638488],
    ],
    languages: ['hi'],
    credit: 'Opus-MT by the University of Helsinki (CC BY 4.0)',
  },
  {
    id: 'translate-more',
    kind: 'translate',
    label: 'Translation: other languages',
    description: 'One model for Portuguese, Polish, Korean, Tagalog, Haitian Creole, Swahili, Somali, Nepali and Burmese. Slower, and rougher for the less common languages.',
    repo: 'Xenova/m2m100_418M',
    rev: '9c374f0b7aca709787cea97b047bfbbd1559d177',
    files: [
      ['config.json', 908],
      ['generation_config.json', 233],
      ['tokenizer.json', 7988527],
      ['tokenizer_config.json', 1813],
      ['onnx/encoder_model_quantized.onnx', 287856370],
      ['onnx/decoder_model_merged_quantized.onnx', 344128178],
    ],
    languages: ['pt', 'pl', 'ko', 'tl', 'ht', 'sw', 'so', 'ne', 'my'],
    credit: 'M2M100 418M by Meta (MIT)',
  },
];

export const packById = (id: string) => PACKS.find((p) => p.id === id);
export const packBytes = (p: ModelPack) => p.files.reduce((n, [, size]) => n + size, 0);
/** The translation pack for a target language: its own Opus-MT pack, else the multilingual one. */
export const translationPackFor = (code: string) =>
  PACKS.find((p) => p.kind === 'translate' && p.id !== 'translate-more' && p.languages?.includes(code)) ?? PACKS.find((p) => p.id === 'translate-more' && p.languages?.includes(code));
