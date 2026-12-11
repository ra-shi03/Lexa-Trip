const Choices = ({ label, options, value, onChange }) => (
  <div>
    <p className="field-label">{label}</p>
    <div className="grid grid-cols-3 gap-2" role="group" aria-label={label}>
      {options.map(([v, text]) => <button key={v} type="button" className="chip justify-center" aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  </div>
);

const TICKET = [['male', 'Male'], ['female', 'Female']];

/** Gender as one-tap buttons. Airlines print only Male or Female, so “Others” also asks which the ticket should show. */
export function GenderPicker({ gender, ticketGender, onChange }) {
  return (
    <div className="space-y-3">
      <Choices label="Gender" options={[...TICKET, ['other', 'Others']]} value={gender} onChange={(v) => onChange({ gender: v })} />
      {gender === 'other' && <Choices label="Airline tickets show only these. Which one is on your ID?" options={TICKET} value={ticketGender} onChange={(v) => onChange({ ticketGender: v })} />}
    </div>
  );
}
