# CV Generator Kit fixtures

Copied from the CV Generator Kit for issue #15. Every CV and job advert in
these files is fictional.

- `CV-GENERATOR-SYSTEM-PROMPT.md`, `CV-REVIEWER-PROMPT.md`: source text for
  the runtime prompts (the runtime copies live in `src/main/modules/cvs/`).
- `cv-tailoring-output.schema.json`: the kit's output contract.
- `cv-template-profiles.json`, `CV-TEMPLATE-AND-QUALITY-GUIDE.md`: role
  profiles and section order.
- `cv-training-examples.jsonl`: examples only (few-shot or prompt tests).
- `cv-heldout-evaluations.jsonl`, `cv-template-tests.json`: tests only.
  Never send `gold_output`, `checks` or `rejected_examples` to the writer.

The two JSON files were reformatted by `oxfmt`; their data is unchanged.
