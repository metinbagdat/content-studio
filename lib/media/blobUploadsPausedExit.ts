/** Side-effect import: put it FIRST in a bulk/local upload script so the script exits before doing any work. */
import { exitIfBlobUploadsPaused } from './blobUploadsPaused'

exitIfBlobUploadsPaused(process.argv[1]?.split(/[\\/]/).pop() ?? 'script')
