import {
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateVideoDto {
  /** Name of the file being uploaded, e.g. `aula.mp4`. */
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  file_name: string;

  /** Declared file size in bytes; above 10737418240 (10 GiB) yields VIDEO_TOO_LARGE. */
  @IsInt()
  @Min(1)
  size_bytes: number;

  /** Declared content type; must start with `video/`, otherwise UNSUPPORTED_CONTENT_TYPE. */
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  content_type: string;

  /** Video title; defaults to `file_name` without its extension. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title?: string;
}
