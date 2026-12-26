import { legalNotice } from '../lib/legal'

const notice = legalNotice()
if (notice) console.log(`\n${notice}\n`)
