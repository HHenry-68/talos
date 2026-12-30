# Bronze voice

Bronze is computer-generated speech. It is a derivative of [Supertonic 2](https://huggingface.co/Supertone/supertonic-2), copyright Supertone Inc., used under the BigScience Open RAIL-M License in [LICENSE](LICENSE). Supertone does not endorse Talos.

**If you use or share these files, you must follow paragraph 5 and Attachment A of that licence.** Among other things, don't use the voice to impersonate anyone, to spread harmful false information, to give medical advice, or in public without saying it is machine-generated.

Changes from the original:

- The four `.onnx` models are the 8-bit versions converted by the [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) project. They are otherwise unchanged.
- `style.bin` is new: a blend of three of Supertonic's own preset voices. No real person's recording was used to make the blend.
- `config.json` is a cut-down copy of the original settings and character table.

`../runtime` is [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1, MIT licence, unmodified except that a source-map comment was removed.
