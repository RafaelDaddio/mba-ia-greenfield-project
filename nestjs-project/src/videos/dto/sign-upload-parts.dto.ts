import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  Min,
} from 'class-validator';
import { MAX_PART_NUMBERS_PER_REQUEST } from '../videos.constants';

export class SignUploadPartsDto {
  /** Part numbers to sign, 1 to 100 unique values; each must not exceed the video's `part_count`, otherwise PART_NUMBER_OUT_OF_RANGE. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PART_NUMBERS_PER_REQUEST)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  part_numbers: number[];
}
