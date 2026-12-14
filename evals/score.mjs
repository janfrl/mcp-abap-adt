// Scores one run against its task.
//
// A call of ListSystems before the work is a detour, not a wrong choice: the tool that counts is the first other one.
// A full task is solved by a right answer, a choice task by a right tool with the right arguments.
// How directly a run got there is counted apart.
export function targetCall(task, calls) {
  if (task.first.length === 1 && task.first[0] === 'ListSystems') return calls[0];
  return calls.find((call) => call.tool !== 'ListSystems') ?? calls[0];
}

export function score(task, run) {
  const target = targetCall(task, run.calls);
  run.tool = target?.tool ?? '(none)';
  run.toolOk = Boolean(target) && task.first.includes(target.tool);
  run.argsOk =
    run.toolOk &&
    Object.entries(task.args ?? {}).every(([name, pattern]) =>
      new RegExp(pattern, 'i').test(String(target.input?.[name] ?? '')),
    );
  run.listedSystemsFirst = run.calls[0]?.tool === 'ListSystems' && target !== run.calls[0];
  if (task.kind === 'full') {
    run.answerOk =
      (task.answer ?? []).every((pattern) => pattern.test(run.answer)) &&
      !(task.absent ?? []).some((pattern) => pattern.test(run.answer));
    run.extraCalls = Math.max(0, run.calls.length - (task.calls ?? 1));
    // The answer decides: a run that looked up the table first and then answered right has solved the task, by a detour.
    run.solved = run.answerOk;
  } else {
    run.solved = run.toolOk && run.argsOk;
  }
  run.sequence = run.calls
    .map((call) => (call.input?.system ? `${call.tool}@${call.input.system}` : call.tool))
    .join(' > ');
  return run;
}
