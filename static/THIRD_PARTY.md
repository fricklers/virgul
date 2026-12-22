# Third-party software in virgül

virgül's own code is under the MIT license. These parts keep their own licenses.

| Part                                                                        | Version                                                    | License    |
| --------------------------------------------------------------------------- | ---------------------------------------------------------- | ---------- |
| [Harper](https://github.com/Automattic/harper) (`harper.js`)                | 3.2.0                                                      | Apache 2.0 |
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime)                | 1.31.1                                                     | MIT        |
| [Proofbird gector-bert-en](https://huggingface.co/proofbird/gector-bert-en) | 2.5.0, revision `354551555cd94befefccfabe3f77abc3a7641ca6` | Apache 2.0 |

The license texts are in `LICENSE-APACHE-2.0.txt` and `LICENSE-ONNXRUNTIME.txt`.

## Changes to the Proofbird model

`scripts/prepare_model.py` converts the weights to 8-bit integers and packs the labels, vocabulary and the verb forms in use into `grammar.json`. `src/gector.ts` reimplements the decoder.

## Proofbird notice

> Proofbird GECToR grammar model (English)
> Copyright 2026 Patrick Andrew Hartnett
>
> This product includes software developed by Patrick Andrew Hartnett for Proofbird
> (https://proofbird.app). Source: https://huggingface.co/proofbird/gector-bert-en
>
> Based on google-bert/bert-base-cased (Apache License 2.0) and the GECToR tagging scheme
> (Omelianchuk et al., 2020; Apache License 2.0).
>
> Fine-tuned on text that includes the proceedings of the European Parliament
> (© European Union, 1996-2011; Europarl, https://www.statmt.org/europarl/),
> reused under the European Parliament's legal notice with the source acknowledged.
