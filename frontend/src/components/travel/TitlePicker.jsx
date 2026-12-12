/** What each title says about the traveller; the airline gets the title and the matching gender */
export const TITLE_GENDER = { Mr: 'male', Mstr: 'male', Mrs: 'female', Miss: 'female', Ms: 'female' };
const TITLES = { adult: ['Mr', 'Mrs', 'Miss'], child: ['Mstr', 'Miss'], infant: ['Mstr', 'Miss'] };

/** Mr / Mrs / Miss (Mstr / Miss for children) as one-tap buttons above the name. Choosing one also sets the gender. */
export function TitlePicker({ type = 'adult', value, onChange }) {
  const options = TITLES[type] || TITLES.adult;
  return (
    <div>
      <p className="field-label">Title</p>
      <div className={`grid gap-2 ${options.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`} role="group" aria-label="Title">
        {options.map((t) => <button key={t} type="button" className="chip justify-center" aria-pressed={value === t} onClick={() => onChange({ title: t, gender: TITLE_GENDER[t], ticketGender: undefined })}>{t}</button>)}
      </div>
    </div>
  );
}
