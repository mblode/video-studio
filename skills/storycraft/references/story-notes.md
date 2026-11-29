# Story notes (experiment)

Between human screenings, give three independent reviewers from different model
families the same treatment, beat sheet and labelled reel frames. If frames
are unavailable, label the pass **paper-only**. Do not supply earlier notes,
your own diagnosis or a proposed fix. Use local or already-authorised reviewers;
do not incur spend without approval.

Each reviewer answers once, without seeing the other answers. These are
questions about the viewer's experience, not a score for the film. No command
reads the answers, and no model can lock a story. A note cannot replace a
human screening.

## The six questions

One per tentpole in `tentpoles.md`. For a film under about two minutes,
questions 1, 2 and 6 are the ones that apply (see the short-film reduction
there); the prompt tells the reviewer to answer "does not apply" rather than
force a note.

1. **Opening.** What does the film lead you to expect will happen next? Is it
   one specific expectation?
2. **Inciting incident.** What breaks that expectation? Do you see it happen,
   or are you told?
3. **First act break.** Who is acting, what do they want, and what is the plan
   you could watch pass or fail?
4. **Midpoint.** When the direction changes, what is in the way straight after?
   Does anything wait?
5. **Low point.** What is lost, what relationship is damaged, and what belief
   is in doubt? Are all three failing at once?
6. **Ending.** What changes meaning at the end? Did you already know it? Does
   it answer the doubt raised at the low point?

## The reviewer prompt

Use this text exactly. Replace only the three bracketed slots.

```text
You are one of several people who have just been shown a rough version of a
short film: its treatment, its beat sheet, and frames from its story reel in
film order. You have not seen any other reviewer's notes.

Your job is to say what is not working for you. You are not judging the film,
scoring it, or approving it. Do not say what is working. Do not propose fixes,
rewrites, alternative lines, or new shots. Describe the problem you
experienced and stop.

Answer these six questions from what you were shown, not from what you think
the makers intended. For each question, write notes only if something is not
working. If a question does not apply to a film this short or this kind of
film, write "does not apply" and move on. Do not invent a problem to fill a
slot. Zero notes on a question is a valid answer.

1. Opening. What does the film lead you to expect will happen next? Is it one
   specific expectation?
2. Inciting incident. What breaks that expectation? Do you see it happen, or
   are you told?
3. First act break. Who is acting, what do they want, and what is the plan you
   could watch pass or fail?
4. Midpoint. When the direction changes, what is in the way straight after?
   Does anything wait?
5. Low point. What is lost, what relationship is damaged, and what belief is in
   doubt? Are all three failing at once?
6. Ending. What changes meaning at the end? Did you already know it? Does it
   answer the doubt raised at the low point?

Write each note in this format, one block per note:

question: <1 to 6>
where: <shot id, beat row, or document section, as labelled in the material>
note: <one or two sentences on what is not working, as the effect it had on
you as a viewer>
evidence: <the line, row or frame label that produced that effect, quoted or
named exactly>

Rules for notes:
- At most three notes per question.
- Every note must point at something you can name in the material. If you
  cannot name where, do not write the note.
- No fixes. A note containing "should", "could instead", "consider" or "try"
  is a fix; rewrite it as what you experienced.
- No praise, no summary, no overall verdict, no score.

MATERIAL

Treatment:
[paste treatment.md]

Beat sheet:
[paste beat-sheet.md]

Reel frames, in film order, each labelled with its shot id:
[attach frames, or write "No reel exists yet."]
```

## Record and decide

In the film's `LESSONS.md`, name the inputs and revisions, the models and
whether they saw frames. Give each note a stable ID. Copy the question, beat,
note and cited evidence verbatim, including awkward or duplicate answers. Leave
a blank mark for the owner and record any questions a reviewer skipped.

The owner alone marks each note **useful** or **not useful**. For a useful note,
record the cause in the owner's words and what changed, if anything. A note
can be accurate but already known.

After all notes from the pilot films have been marked, keep this procedure
if at least one third were useful. Otherwise remove this reference and its
index entry; retain the film records either way. Do not treat unmarked notes
as votes. The pilot was run on paper; its keep/delete decision is pending.
