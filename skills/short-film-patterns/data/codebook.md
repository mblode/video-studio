# Coding a short film's narrative

One JSON object per line, one line per film, in the order of your batch. Closed fields take ONLY the values listed. Free text is in your own words: never copy a source sentence. If you cannot support a value, use null (or "unknown" where listed). A null is a good answer; a guess is not.

| Field | Value |
| --- | --- |
| id | copy from the batch |
| evidence | plot (batch text describes the story) / lead (only an intro) / web (you found a synopsis elsewhere) / none |
| evidence_url | the page you relied on |
| kind | story / gag (a chain of jokes, no lasting change) / nonfiction / essay (argument or meditation) / abstract |
| logline | at most 30 words: who, wants what, what is in the way, how it lands. null if evidence is none |
| protagonist | a few words |
| want | the visible goal, a few words |
| obstacle | a few words |
| engine | pursuit (one goal, rising obstacles) / rivalry (two sides want the same thing or opposite things) / bond (two parties grow close or mend) / transformation (someone or something becomes other) / deception (a lie or secret, then exposure) / quest (a journey to somewhere) / life-span (a life or era compressed) / moral-test (one choice under pressure) / misunderstanding (a wrong belief, then the truth) / escalation (a situation repeated and made worse) / portrait (a person or place observed) / other |
| carrier | the ONE physical object whose MEANING changes during the film, or null. A prop that is merely used is not a carrier |
| carrier_states | array of 2 to 4 short phrases, what the object means at each stage, or null |
| turn | the event that changes everything, one sentence |
| turn_type | gives-something-up / discovery / choice-to-stay / acceptance / trick / accident / recognition / refusal / rescue / none |
| turn_by | protagonist / antagonist / helper / chance / none (who causes the turn) |
| final_image | the last thing we see, one phrase, or null |
| ending | reunion / loss-accepted / irony / triumph / passing-on / return (back where it began, changed) / defeat / open / none |
| bookend | true / false / null: the end deliberately repeats the opening with a changed meaning |
| words | none (no intelligible speech) / sparse / narrated / spoken / unknown |
| span | scene / day / weeks / years / lifetime / unknown |
| principals | integer, characters the story cannot do without, or null |
| generations | true / false: the relationship between generations of a family drives it |
| runtime_min | number, or null |
| craft | one sentence, at most 25 words: the most reusable thing this film does with STORY. Specific to this film. null if evidence is thin |
| confidence | high / medium / low |

Judge each film from the evidence, not from its fame. If you know the film well and the text is thin, find a page that supports what you remember and cite it; do not code from memory alone.
