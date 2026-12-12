import { LogOut } from 'lucide-react';
import { Button } from '@/components/ui';
import { Popup } from '@/components/ui/Popup';

/** Animated "Sign out?" confirmation. The caller ends the session in `onConfirm`. */
export default function SignOutPopup({ open, onClose, onConfirm }) {
  return (
    <Popup open={open} onClose={onClose} label="Sign out">
      <div className="pt-2 text-center">
        <span className="pop-in mx-auto grid h-20 w-20 place-items-center rounded-full bg-danger/10 text-danger"><LogOut size={38} /></span>
        <h2 className="stagger mt-4 text-2xl font-extrabold" style={{ '--i': 0 }}>Sign out?</h2>
        <p className="stagger mt-1 text-[15px] text-muted" style={{ '--i': 1 }}>You will need to sign in again with an OTP to see your trips and book faster.</p>
        <div className="stagger mt-5 grid grid-cols-2 gap-3" style={{ '--i': 2 }}>
          <Button variant="outline" block onClick={onClose}>Stay signed in</Button>
          <Button block icon={LogOut} className="!bg-danger" onClick={onConfirm}>Sign out</Button>
        </div>
      </div>
    </Popup>
  );
}
