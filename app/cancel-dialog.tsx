import { ConfirmDialog } from './confirm-dialog'
import { LocalTime } from './local-time'

type Props = {
  action: (form: FormData) => Promise<void>
  id: string; kind: string; iso: string
} & (
  | { admin?: false; booking: string | null; hosting: boolean; partner: string | null }
  | { admin: true; host: string }
)

export function CancelDialog(props: Props) {
  const { action, id, kind, iso } = props
  const removing = props.admin || props.hosting
  const confirm = removing ? 'Remove session' : 'Cancel booking'
  const time = <LocalTime iso={iso} />
  return <ConfirmDialog action={action} trigger={confirm} confirm={confirm}
    title={removing ? 'Remove this session?' : 'Cancel your booking?'}
    keep={removing ? 'Keep session' : 'Keep booking'}
    progress={removing ? 'Removing session…' : 'Canceling booking…'}
    body={props.admin
      // The admin page doesn't load bookings, so this has to be true with or without one.
      ? <>{props.host}’s {kind} session on {time} will be removed. If someone has booked it, their booking will also be canceled, and we’ll email both them and the host.</>
      : !props.hosting ? <>Your booking for {props.partner}’s {kind} session on {time} will be canceled, and we’ll email you both. The session will also close, so nobody can book it again.</>
      : props.booking ? <>Your {kind} session on {time} will be removed. {props.partner}’s booking will also be canceled, and we’ll email you both.</>
      : <>Your {kind} session on {time} will be removed, and members will no longer be able to book it.</>}>
    <input type="hidden" name="id" value={id} />
    {props.admin ? <input type="hidden" name="admin" value="true" />
      : <input type="hidden" name="booking" value={props.booking ?? ''} />}
  </ConfirmDialog>
}
