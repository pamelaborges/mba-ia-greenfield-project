import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class InitiateUploadDto {
  /** Original file name, used as the default title. */
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  fileName: string;

  /** Declared size in bytes. The 10 GiB ceiling is a domain rule (413). */
  @IsInt()
  @Min(1)
  fileSize: number;

  /** Declared MIME type. The allowlist is a domain rule (415). */
  @IsString()
  @IsNotEmpty()
  contentType: string;

  /** Optional title; defaults to the file name without extension. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  title?: string;
}
